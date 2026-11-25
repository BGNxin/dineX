import { currentUser, db, sameOrigin } from '@/lib/server/auth';
import type { Pool, PoolClient } from 'pg';
import { hasPermission } from '@/lib/server/permissions';
import { asRecord, idempotencyKey, jsonBodyLimited, optionalText, requiredText, stableHash } from '@/lib/server/operations';
import { jsonError, jsonOk } from '@/lib/server/http';
import { amountPaise, hasCurrentPermission, maxCateringPaise, moneyString, parseInvoiceLines } from '@/lib/server/catering';

type Context = { params: Promise<{ id: string }> };
const invoiceSelect = `SELECT i.id,'CAT-INV-'||lpad(i.invoice_number::text,6,'0') AS reference,i.booking_id AS "bookingId",i.quote_id AS "quoteId",q.revision AS "quoteRevision",
  i.subtotal::text AS subtotal,i.tax_amount::text AS "taxAmount",i.total::text AS total,i.tax_note AS "taxNote",i.issued_at AS "issuedAt",u.display_name AS "issuedByName",
  COALESCE(credits.amount,0)::text AS credited,COALESCE(paid.amount,0)::text AS paid,
  GREATEST(i.total-COALESCE(credits.amount,0)-COALESCE(paid.amount,0),0)::text AS outstanding
  FROM dinex_catering_invoices i JOIN dinex_catering_quotes q ON q.id=i.quote_id LEFT JOIN dinex_users u ON u.id=i.issued_by
  LEFT JOIN LATERAL(SELECT sum(c.amount) AS amount FROM dinex_catering_credit_notes c WHERE c.invoice_id=i.id) credits ON true
  LEFT JOIN LATERAL(SELECT sum(a.amount) AS amount FROM dinex_catering_payment_allocations a JOIN dinex_catering_payments p ON p.id=a.payment_id WHERE a.invoice_id=i.id AND p.status='posted') paid ON true`;

async function readInvoice(client: Pool | PoolClient, invoiceId: string) {
  const invoice = await client.query(`${invoiceSelect} WHERE i.id=$1`, [invoiceId]);
  if (!invoice.rows[0]) return null;
  const lines = await client.query(`SELECT id,quote_line_id AS "quoteLineId",meal_slot AS "mealSlot",item_name AS "itemName",billed_quantity AS quantity,unit_rate::text AS "unitRate",tax_amount::text AS "taxAmount",line_total::text AS "lineTotal" FROM dinex_catering_invoice_lines WHERE invoice_id=$1 ORDER BY id`, [invoiceId]);
  const credits = await client.query(`SELECT id,'CAT-CN-'||lpad(credit_note_number::text,6,'0') AS reference,amount::text AS amount,reason,created_at AS "createdAt" FROM dinex_catering_credit_notes WHERE invoice_id=$1 ORDER BY created_at DESC`, [invoiceId]);
  const events = await client.query(`SELECT e.action,e.reason,e.changes,e.created_at AS "createdAt",u.display_name AS "actorName"
      FROM dinex_catering_financial_events e LEFT JOIN dinex_users u ON u.id=e.actor_user_id
      WHERE (e.entity_type='invoice' AND e.entity_id=$1)
        OR (e.entity_type='credit_note' AND e.entity_id IN (SELECT id FROM dinex_catering_credit_notes WHERE invoice_id=$1))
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
    if (body.manuallyConfirmed !== true) return jsonError('Confirm billed quantities, rates and tax amounts manually before issuing an invoice.', 400);
    const reason = requiredText(body.confirmationReason, 'Manual billing confirmation', 500, 5);
    if (typeof body.quoteId !== 'string' || !/^[0-9a-f-]{36}$/i.test(body.quoteId)) return jsonError('Choose the accepted quote for invoicing.', 400);
    const lines = parseInvoiceLines(body.lines);
    const taxNote = optionalText(body.taxNote, 'Invoice tax note', 500);
    const key = idempotencyKey(body.idempotencyKey);
    const requestHash = stableHash({ bookingId: id, quoteId: body.quoteId, reason, taxNote, lines: lines.map((line) => ({ ...line, unitRatePaise: line.unitRatePaise.toString(), taxPaise: line.taxPaise.toString(), totalPaise: line.totalPaise.toString() })).sort((a, b) => a.quoteLineId.localeCompare(b.quoteLineId)) });
    await client.query('BEGIN');
    if (!(await hasCurrentPermission(client, actor, 'billing.create'))) { await client.query('ROLLBACK'); return jsonError('Invoice issuance permission is no longer active.', 403); }
    const booking = await client.query('SELECT id,status FROM dinex_catering_bookings WHERE id=$1 FOR UPDATE', [id]);
    if (!booking.rows[0]) { await client.query('ROLLBACK'); return jsonError('Catering booking not found.', 404); }
    if (!['confirmed', 'completed'].includes(booking.rows[0].status)) { await client.query('ROLLBACK'); return jsonError('Only confirmed bookings can be invoiced.', 409); }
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
    const inserted = await client.query(`INSERT INTO dinex_catering_invoices(booking_id,quote_id,subtotal,tax_amount,total,tax_note,idempotency_key,request_hash,issued_by)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`, [id, body.quoteId, moneyString(subtotalPaise), moneyString(taxPaise), moneyString(totalPaise), taxNote, key, requestHash, actor.id]);
    const invoiceId = inserted.rows[0].id as string;
    for (const line of lines) {
      const source = quoteById.get(line.quoteLineId);
      await client.query(`INSERT INTO dinex_catering_invoice_lines(invoice_id,quote_line_id,meal_slot,item_name,billed_quantity,unit_rate,tax_amount,line_total)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8)`, [invoiceId, line.quoteLineId, source.meal_slot, source.item_name, line.quantity, moneyString(line.unitRatePaise), moneyString(line.taxPaise), moneyString(line.totalPaise)]);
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
    if (/required|between|characters|valid|greater|whole number|invoice line|tax amount|supported|JSON|key/i.test(message)) return jsonError(message, 400);
    if (/accepted quote|confirmed booking|Billed quantity|Invoice total|already|different billing/i.test(message)) return jsonError(message, 409);
    if ((error as { code?: string }).code === '23505') return jsonError('An invoice has already been issued for this quote.', 409);
    console.error('Catering invoice issuance failed:', error);
    return jsonError('Could not issue catering invoice.', 500);
  } finally { client.release(); }
}
