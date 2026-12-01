import { currentUser, db, sameOrigin } from '@/lib/server/auth';
import type { AuthUser } from '@/lib/server/auth';
import type { Pool, PoolClient } from 'pg';
import { hasPermission } from '@/lib/server/permissions';
import { asRecord, idempotencyKey, jsonBodyLimited, optionalText, requiredText, stableHash, validDate } from '@/lib/server/operations';
import { jsonError, jsonOk } from '@/lib/server/http';
import { amountPaise, hasCurrentPermission, maxCateringPaise, moneyString, parseCateringTaxFields, parseInvoiceLines, validateCateringTaxPolicy } from '@/lib/server/catering';

type Context = { params: Promise<{ id: string }> };
const invoiceSelect = `SELECT i.id,'CAT-INV-'||lpad(i.invoice_number::text,6,'0') AS reference,i.booking_id AS "bookingId",i.quote_id AS "quoteId",q.revision AS "quoteRevision",
  i.subtotal::text AS subtotal,i.tax_amount::text AS "taxAmount",i.total::text AS total,i.tax_note AS "taxNote",i.invoice_type AS "invoiceType",i.due_date::text AS "dueDate",i.supply_date::text AS "supplyDate",i.acceptance_date::text AS "acceptanceDate",i.issued_at AS "issuedAt",u.display_name AS "issuedByName",
  COALESCE(credits.amount,0)::text AS credited,GREATEST(COALESCE(paid.amount,0)-COALESCE(refunds.amount,0),0)::text AS paid,
  GREATEST(i.total-COALESCE(credits.amount,0)-COALESCE(paid.amount,0)+COALESCE(refunds.amount,0),0)::text AS outstanding
  FROM dinex_catering_invoices i JOIN dinex_catering_quotes q ON q.id=i.quote_id LEFT JOIN dinex_users u ON u.id=i.issued_by
  LEFT JOIN LATERAL(SELECT sum(c.amount) AS amount FROM dinex_catering_credit_notes c WHERE c.invoice_id=i.id) credits ON true
  LEFT JOIN LATERAL(SELECT sum(a.amount) AS amount FROM dinex_catering_payment_allocations a JOIN dinex_catering_payments p ON p.id=a.payment_id WHERE a.invoice_id=i.id AND p.status='posted') paid ON true
  LEFT JOIN LATERAL(SELECT sum(r.amount) AS amount FROM dinex_catering_refunds r WHERE r.invoice_id=i.id) refunds ON true`;

async function readInvoice(client: Pool | PoolClient, invoiceId: string) {
  const invoice = await client.query(`${invoiceSelect} WHERE i.id=$1`, [invoiceId]);
  if (!invoice.rows[0]) return null;
  const lines = await client.query(`SELECT id,quote_line_id AS "quoteLineId",meal_slot AS "mealSlot",item_name AS "itemName",billed_quantity AS quantity,unit_rate::text AS "unitRate",tax_amount::text AS "taxAmount",tax_treatment AS "taxTreatment",sac_code AS "sacCode",tax_rate_percent::text AS "taxRatePercent",cgst_amount::text AS "cgstAmount",sgst_amount::text AS "sgstAmount",igst_amount::text AS "igstAmount",line_total::text AS "lineTotal" FROM dinex_catering_invoice_lines WHERE invoice_id=$1 ORDER BY id`, [invoiceId]);
  const credits = await client.query(`SELECT id,'CAT-CN-'||lpad(credit_note_number::text,6,'0') AS reference,amount::text AS amount,reason,created_at AS "createdAt" FROM dinex_catering_credit_notes WHERE invoice_id=$1 ORDER BY created_at DESC`, [invoiceId]);
  const events = await client.query(`SELECT e.action,e.reason,e.changes,e.created_at AS "createdAt",u.display_name AS "actorName"
      FROM dinex_catering_financial_events e LEFT JOIN dinex_users u ON u.id=e.actor_user_id
      WHERE (e.entity_type='invoice' AND e.entity_id=$1)
        OR (e.entity_type='credit_note' AND e.entity_id IN (SELECT id FROM dinex_catering_credit_notes WHERE invoice_id=$1))
        OR (e.entity_type='refund' AND e.entity_id IN (SELECT id FROM dinex_catering_refunds WHERE invoice_id=$1))
      ORDER BY e.created_at DESC LIMIT 100`, [invoiceId]);
  return { ...invoice.rows[0], lines: lines.rows, creditNotes: credits.rows, history: events.rows };
}

export async function GET(_request: Request, { params }: Context) {
  const actor = await currentUser().catch(() => null);
  if (!actor || (!hasPermission(actor, 'billing.view') && !hasPermission(actor, 'billing.create'))) return jsonError('Catering billing access required.', 403);
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) return jsonError('Catering booking not found.', 404);
  try {
    const rows = await db().query(`SELECT i.id FROM dinex_catering_invoices i WHERE i.booking_id=$1 ORDER BY i.issued_at DESC LIMIT 100`, [id]);
    const invoices = await Promise.all(rows.rows.map((row) => readInvoice(db(), row.id)));
    return jsonOk({ invoices: invoices.filter(Boolean) });
  } catch (error) {
    console.error('Catering invoice read failed:', error);
    return jsonError('Could not load catering invoices.', 503);
  }
}

export async function POST(request: Request, { params }: Context) {
  if (!sameOrigin(request)) return jsonError('Invalid request origin.', 403);
  const actor = await currentUser().catch(() => null);
  if (!actor || !hasPermission(actor, 'billing.create')) return jsonError('Owner-authorized invoice issuance permission required.', 403);
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) return jsonError('Catering booking not found.', 404);
  const client = await db().connect();
  try {
    const body = asRecord(await jsonBodyLimited(request));
    if (body.invoiceType === 'cancellation') return await issueCancellationInvoice(client, id, actor, body);
    if (body.invoiceType !== undefined && body.invoiceType !== 'service') return jsonError('Choose a supported invoice type.', 400);
    if (body.manuallyConfirmed !== true) return jsonError('Confirm billed quantities, rates and tax amounts manually before issuing an invoice.', 400);
    const reason = requiredText(body.confirmationReason, 'Manual billing confirmation', 500, 5);
    if (typeof body.quoteId !== 'string' || !/^[0-9a-f-]{36}$/i.test(body.quoteId)) return jsonError('Choose the accepted quote for invoicing.', 400);
    const lines = parseInvoiceLines(body.lines);
    const taxNote = optionalText(body.taxNote, 'Invoice tax note', 500);
    const requestedDueDate = body.dueDate === undefined || body.dueDate === '' ? null : validDate(body.dueDate, 'Payment due date');
    const acceptanceDate = body.acceptanceDate === undefined || body.acceptanceDate === '' ? null : validDate(body.acceptanceDate, 'Service acceptance/deemed acceptance date');
    const key = idempotencyKey(body.idempotencyKey);
    await client.query('BEGIN');
    if (!(await hasCurrentPermission(client, actor, 'billing.create'))) { await client.query('ROLLBACK'); return jsonError('Invoice issuance permission is no longer active.', 403); }
    const booking = await client.query('SELECT id,status FROM dinex_catering_bookings WHERE id=$1 FOR UPDATE', [id]);
    if (!booking.rows[0]) { await client.query('ROLLBACK'); return jsonError('Catering booking not found.', 404); }
    if (!['confirmed', 'completed'].includes(booking.rows[0].status)) { await client.query('ROLLBACK'); return jsonError('Only confirmed bookings can be invoiced.', 409); }
    const profile = await client.query('SELECT gst_registration_status,gstin,supplier_state_code,default_payment_due_days,msme_classification FROM dinex_business_profile WHERE id=1');
    const supply = await client.query(`SELECT event_date::text AS supply_date,venue_state_code FROM dinex_catering_bookings WHERE id=$1`, [id]);
    if (profile.rows[0]) validateCateringTaxPolicy(lines, profile.rows[0], supply.rows[0]?.venue_state_code ?? null);
    const isMsme = ['micro','small'].includes(profile.rows[0]?.msme_classification);
    if (isMsme && !acceptanceDate) throw new Error('Enter the service acceptance/deemed acceptance date for the registered micro or small enterprise.');
    const terms = await client.query(`SELECT current_date::text AS issue_date,COALESCE($1::date,current_date+($2::int))::text AS due_date,current_date > $3::date+30 AS tax_invoice_deadline_passed,
      ($4::date IS NOT NULL AND $4::date > current_date) AS acceptance_date_in_future,
      ($4::date IS NOT NULL AND $4::date < $3::date) AS acceptance_before_service,
      COALESCE($1::date,current_date+($2::int)) > $4::date+45 AS msme_payment_deadline_passed`, [requestedDueDate,profile.rows[0]?.default_payment_due_days ?? null,supply.rows[0].supply_date,acceptanceDate]);
    if (terms.rows[0].due_date === null) throw new Error('Enter a payment due date or configure a default payment term in Settings.');
    if (terms.rows[0].due_date < terms.rows[0].issue_date) throw new Error('Payment due date cannot be before invoice issue date.');
    if (terms.rows[0].tax_invoice_deadline_passed) throw new Error('The GST service-invoice deadline has passed. Review with your tax adviser before proceeding.');
    if (terms.rows[0].acceptance_date_in_future) throw new Error('The service acceptance/deemed acceptance date cannot be in the future.');
    if (terms.rows[0].acceptance_before_service) throw new Error('The acceptance/deemed acceptance date cannot be before the catering service date.');
    if (isMsme && terms.rows[0].msme_payment_deadline_passed) throw new Error('The configured due date exceeds 45 days from the recorded acceptance/deemed acceptance date for this registered micro or small enterprise.');
    const dueDate = terms.rows[0].due_date as string;
    const requestHash = stableHash({ bookingId: id, quoteId: body.quoteId, reason, taxNote, dueDate, acceptanceDate, lines: lines.map((line) => Object.fromEntries(Object.entries(line).map(([key, value]) => [key, typeof value === 'bigint' ? value.toString() : value]))).sort((a, b) => String(a.quoteLineId).localeCompare(String(b.quoteLineId))) });
    const duplicate = await client.query('SELECT id,request_hash FROM dinex_catering_invoices WHERE idempotency_key=$1 FOR UPDATE', [key]);
    if (duplicate.rows[0]) {
      if (duplicate.rows[0].request_hash !== requestHash) { await client.query('ROLLBACK'); return jsonError('This invoice key was used for different billing details.', 409); }
      const invoice = await readInvoice(client, duplicate.rows[0].id);
      await client.query('COMMIT');
      return jsonOk({ invoice, duplicate: true });
    }
    const quote = await client.query("SELECT id,status,total FROM dinex_catering_quotes WHERE id=$1 AND booking_id=$2 FOR UPDATE", [body.quoteId, id]);
    if (!quote.rows[0] || quote.rows[0].status !== 'accepted') { await client.query('ROLLBACK'); return jsonError('Invoices can only be issued from an accepted quote for this booking.', 409); }
    const quoteLines = await client.query('SELECT id,meal_slot,item_name,quantity FROM dinex_catering_quote_lines WHERE quote_id=$1 ORDER BY id FOR UPDATE', [body.quoteId]);
    const quoteById = new Map(quoteLines.rows.map((line) => [line.id as string, line]));
    if (lines.some((line) => !quoteById.has(line.quoteLineId))) throw new Error('Every invoice line must come from the accepted quote.');
    for (const line of lines) if (line.quantity > Number(quoteById.get(line.quoteLineId).quantity)) throw new Error('Billed quantity cannot exceed the accepted quoted quantity; issue a revised accepted quote first.');
    const subtotalPaise = lines.reduce((sum, line) => sum + BigInt(line.quantity) * line.unitRatePaise, BigInt(0));
    const taxPaise = lines.reduce((sum, line) => sum + line.taxPaise, BigInt(0));
    const totalPaise = subtotalPaise + taxPaise;
    if (subtotalPaise <= BigInt(0) || totalPaise <= BigInt(0) || totalPaise > maxCateringPaise) throw new Error('Invoice total must be positive and within the supported range.');
    if (totalPaise > amountPaise(quote.rows[0].total, 'Accepted quote total', true)) throw new Error('Invoice total cannot exceed the accepted quote.');
    const inserted = await client.query(`INSERT INTO dinex_catering_invoices(booking_id,quote_id,subtotal,tax_amount,total,tax_note,due_date,supply_date,acceptance_date,invoice_type,idempotency_key,request_hash,issued_by)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,'service',$10,$11,$12) RETURNING id`, [id, body.quoteId, moneyString(subtotalPaise), moneyString(taxPaise), moneyString(totalPaise), taxNote, dueDate, supply.rows[0].supply_date, acceptanceDate, key, requestHash, actor.id]);
    const invoiceId = inserted.rows[0].id as string;
    for (const line of lines) {
      const source = quoteById.get(line.quoteLineId);
      await client.query(`INSERT INTO dinex_catering_invoice_lines(invoice_id,quote_line_id,meal_slot,item_name,billed_quantity,unit_rate,tax_amount,line_total,tax_treatment,sac_code,tax_rate_percent,cgst_amount,sgst_amount,igst_amount)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)`, [invoiceId, line.quoteLineId, source.meal_slot, source.item_name, line.quantity, moneyString(line.unitRatePaise), moneyString(line.taxPaise), moneyString(line.totalPaise),line.taxTreatment,line.sacCode,line.taxRatePercent,moneyString(line.cgstPaise),moneyString(line.sgstPaise),moneyString(line.igstPaise)]);
    }
    await client.query(`INSERT INTO dinex_catering_financial_events(booking_id,entity_type,entity_id,actor_user_id,action,reason,changes)
      VALUES($1,'invoice',$2,$3,'issued',$4,$5::jsonb)`, [id, invoiceId, actor.id, reason, JSON.stringify({ quoteId: body.quoteId, subtotal: moneyString(subtotalPaise), taxAmount: moneyString(taxPaise), total: moneyString(totalPaise), lines: lines.length, manuallyConfirmed: true })]);
    const invoice = await readInvoice(client, invoiceId);
    await client.query('COMMIT');
    return jsonOk({ invoice, duplicate: false }, 201);
  } catch (error) {
    await client.query('ROLLBACK');
    if (error instanceof Error && error.message === 'PAYLOAD_TOO_LARGE') return jsonError('Request body exceeds the 1 MB limit.', 413);
    const message = error instanceof Error ? error.message : '';
    if (/required|between|characters|valid|greater|whole number|invoice line|tax|SAC|GST|state|due date|payment term|deadline|acceptance|deemed|supported|JSON|key/i.test(message)) return jsonError(message, 400);
    if (/accepted quote|confirmed booking|Billed quantity|Invoice total|already|different billing|deadline/i.test(message)) return jsonError(message, 409);
    if ((error as { code?: string }).code === '23505') return jsonError('An invoice has already been issued for this quote.', 409);
    console.error('Catering invoice issuance failed:', error);
    return jsonError('Could not issue catering invoice.', 500);
  } finally { client.release(); }
}

async function issueCancellationInvoice(client: import('pg').PoolClient, bookingId: string, actor: AuthUser, body: Record<string, unknown>) {
  if (body.manuallyConfirmed !== true) return jsonError('Confirm the agreed cancellation charge, tax treatment and due date manually before invoicing.', 400);
  const reason = requiredText(body.confirmationReason, 'Manual cancellation invoice confirmation', 500, 5);
  const requestedDueDate = body.dueDate === undefined || body.dueDate === '' ? null : validDate(body.dueDate, 'Payment due date');
  const supplyDate = validDate(body.supplyDate, 'Tax supply date');
  const acceptanceDate = body.acceptanceDate === undefined || body.acceptanceDate === '' ? null : validDate(body.acceptanceDate, 'Acceptance/deemed acceptance date');
  const taxNote = optionalText(body.taxNote, 'Invoice tax note', 500);
  const key = idempotencyKey(body.idempotencyKey);
  await client.query('BEGIN');
  try {
    if (!(await hasCurrentPermission(client, actor, 'billing.create'))) { await client.query('ROLLBACK'); return jsonError('Invoice issuance permission is no longer active.', 403); }
    const booking = await client.query('SELECT id,status,event_date,meal_slot,venue_state_code FROM dinex_catering_bookings WHERE id=$1 FOR UPDATE', [bookingId]);
    if (!booking.rows[0] || booking.rows[0].status !== 'cancelled') { await client.query('ROLLBACK'); return jsonError('A cancellation invoice requires a cancelled booking.', 409); }
    const cancellation = await client.query(`SELECT c.id,c.quote_id,c.charge_amount::text AS fee,c.tax_amount::text AS tax,c.cancellation_terms,q.status AS quote_status
      FROM dinex_catering_cancellations c LEFT JOIN dinex_catering_quotes q ON q.id=c.quote_id WHERE c.booking_id=$1 FOR UPDATE OF c`, [bookingId]);
    const record = cancellation.rows[0];
    if (!record?.quote_id || record.quote_status !== 'accepted' || Number(record.fee) <= 0) { await client.query('ROLLBACK'); return jsonError('No accepted quote with a positive, contractually agreed cancellation charge is available to invoice.', 409); }
    const amount = amountPaise(record.fee, 'Agreed cancellation charge', true);
    const tax = parseCateringTaxFields({ ...body, taxAmount: record.tax }, 'Cancellation charge', amount);
    if (moneyString(tax.taxPaise) !== record.tax) { await client.query('ROLLBACK'); return jsonError('Tax components must exactly match the manually agreed cancellation tax amount.', 400); }
    const profile = await client.query('SELECT gst_registration_status,gstin,supplier_state_code,default_payment_due_days,msme_classification FROM dinex_business_profile WHERE id=1');
    if (profile.rows[0]) validateCateringTaxPolicy([tax], profile.rows[0], booking.rows[0].venue_state_code);
    const isMsme = ['micro','small'].includes(profile.rows[0]?.msme_classification);
    if (isMsme && !acceptanceDate) { await client.query('ROLLBACK'); return jsonError('Enter the cancellation charge acceptance/deemed acceptance date for the registered micro or small enterprise.', 400); }
    const terms = await client.query(`SELECT current_date::text AS issue_date,COALESCE($1::date,current_date+($3::int))::text AS due_date,current_date > $2::date+30 AS tax_invoice_deadline_passed,
      ($4::date IS NOT NULL AND $4::date > current_date) AS acceptance_date_in_future,
      ($4::date IS NOT NULL AND $4::date < $2::date) AS acceptance_before_supply,
      COALESCE($1::date,current_date+($3::int)) > $4::date+45 AS msme_payment_deadline_passed`, [requestedDueDate,supplyDate,profile.rows[0]?.default_payment_due_days ?? null,acceptanceDate]);
    if (!terms.rows[0].due_date) { await client.query('ROLLBACK'); return jsonError('Enter a payment due date or configure a default payment term in Settings.', 400); }
    if (terms.rows[0].due_date < terms.rows[0].issue_date) { await client.query('ROLLBACK'); return jsonError('Payment due date cannot be before invoice issue date.', 400); }
    if (terms.rows[0].acceptance_date_in_future) { await client.query('ROLLBACK'); return jsonError('The acceptance/deemed acceptance date cannot be in the future.', 400); }
    if (terms.rows[0].acceptance_before_supply) { await client.query('ROLLBACK'); return jsonError('The acceptance/deemed acceptance date cannot be before the cancellation-charge supply date.', 400); }
    if (terms.rows[0].tax_invoice_deadline_passed) { await client.query('ROLLBACK'); return jsonError('The GST service-invoice deadline has passed. Review with your tax adviser before proceeding.', 409); }
    if (isMsme && terms.rows[0].msme_payment_deadline_passed) { await client.query('ROLLBACK'); return jsonError('The configured due date exceeds 45 days from the recorded acceptance/deemed acceptance date for this registered micro or small enterprise.', 400); }
    const dueInput = terms.rows[0].due_date as string;
    const hash = stableHash({ bookingId, cancellationId: record.id, reason, dueDate: dueInput, supplyDate, acceptanceDate, taxNote, amount: moneyString(amount), tax: Object.fromEntries(Object.entries(tax).map(([field,value])=>[field,typeof value==='bigint'?value.toString():value])) });
    const duplicate = await client.query('SELECT id,request_hash FROM dinex_catering_invoices WHERE idempotency_key=$1 FOR UPDATE', [key]);
    if (duplicate.rows[0]) {
      if (duplicate.rows[0].request_hash !== hash) { await client.query('ROLLBACK'); return jsonError('This invoice key was used for different cancellation invoice details.', 409); }
      const invoice = await readInvoice(client, duplicate.rows[0].id);
      await client.query('COMMIT');
      return jsonOk({ invoice, duplicate: true });
    }
    const inserted = await client.query(`INSERT INTO dinex_catering_invoices(booking_id,quote_id,cancellation_id,invoice_type,subtotal,tax_amount,total,tax_note,due_date,supply_date,acceptance_date,idempotency_key,request_hash,issued_by)
      VALUES($1,$2,$3,'cancellation',$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING id`, [bookingId,record.quote_id,record.id,moneyString(amount),record.tax,moneyString(amount+tax.taxPaise),taxNote,dueInput,supplyDate,acceptanceDate,key,hash,actor.id]);
    const invoiceId = inserted.rows[0].id as string;
    await client.query(`INSERT INTO dinex_catering_invoice_lines(invoice_id,quote_line_id,meal_slot,item_name,billed_quantity,unit_rate,tax_amount,line_total,tax_treatment,sac_code,tax_rate_percent,cgst_amount,sgst_amount,igst_amount)
      VALUES($1,NULL,$2,'Agreed cancellation charge',1,$3,$4,$5,$6,$7,$8,$9,$10,$11)`, [invoiceId,booking.rows[0].meal_slot,moneyString(amount),record.tax,moneyString(amount+tax.taxPaise),tax.taxTreatment,tax.sacCode,tax.taxRatePercent,moneyString(tax.cgstPaise),moneyString(tax.sgstPaise),moneyString(tax.igstPaise)]);
    await client.query(`INSERT INTO dinex_catering_financial_events(booking_id,entity_type,entity_id,actor_user_id,action,reason,changes)
      VALUES($1,'invoice',$2,$3,'issued_cancellation',$4,$5::jsonb)`, [bookingId,invoiceId,actor.id,reason,JSON.stringify({invoiceType:'cancellation',cancellationId:record.id,supplyDate,dueDate:dueInput,total:moneyString(amount+tax.taxPaise),manuallyConfirmed:true})]);
    const invoice = await readInvoice(client, invoiceId);
    await client.query('COMMIT');
    return jsonOk({ invoice, duplicate: false }, 201);
  } catch (error) {
    await client.query('ROLLBACK');
    if (error instanceof Error && error.message === 'PAYLOAD_TOO_LARGE') return jsonError('Request body exceeds the 1 MB limit.', 413);
    const message = error instanceof Error ? error.message : '';
    if (/required|between|characters|valid|tax|SAC|GST|state|amount|date|JSON|key/i.test(message)) return jsonError(message, 400);
    if ((error as { code?: string }).code === '23505') return jsonError('A cancellation invoice has already been issued for this cancellation.', 409);
    console.error('Catering cancellation invoice issuance failed:', error);
    return jsonError('Could not issue the cancellation invoice.', 500);
  }
}
