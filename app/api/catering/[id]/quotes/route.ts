import { currentUser, db, sameOrigin } from '@/lib/server/auth';
import type { Pool, PoolClient } from 'pg';
import { hasPermission } from '@/lib/server/permissions';
import { asRecord, idempotencyKey, jsonBodyLimited, optionalText, requiredText, stableHash, validDate } from '@/lib/server/operations';
import { jsonError, jsonOk } from '@/lib/server/http';
import { amountPaise, cateringSlots, hasCurrentPermission, moneyString, parseQuoteLines, validateCateringTaxPolicy } from '@/lib/server/catering';

type Context = { params: Promise<{ id: string }> };
const selectQuote = `SELECT q.id,'CQT-'||lpad(q.quote_number::text,6,'0') AS reference,q.revision,q.status,
  q.subtotal::text AS subtotal,q.tax_amount::text AS "taxAmount",q.total::text AS total,q.tax_note AS "taxNote",q.terms,q.valid_until::text AS "validUntil",q.cancellation_terms AS "cancellationTerms",q.cancellation_fee_amount::text AS "cancellationFeeAmount",q.cancellation_fee_tax_amount::text AS "cancellationFeeTaxAmount",
  q.created_at AS "createdAt",q.decided_at AS "decidedAt",q.decision_reason AS "decisionReason",
  creator.display_name AS "createdByName",decider.display_name AS "decidedByName"
  FROM dinex_catering_quotes q LEFT JOIN dinex_users creator ON creator.id=q.created_by LEFT JOIN dinex_users decider ON decider.id=q.decided_by`;

async function readQuote(client: Pool | PoolClient, quoteId: string) {
  const quote = await client.query(`${selectQuote} WHERE q.id=$1`, [quoteId]);
  if (!quote.rows[0]) return null;
  const lines = await client.query(`SELECT l.id,l.line_number AS "lineNumber",l.dish_id AS "dishId",l.meal_slot AS "mealSlot",l.item_name AS "itemName",l.local_name AS "localName",l.quantity,l.unit_rate::text AS "unitRate",l.tax_amount::text AS "taxAmount",l.tax_treatment AS "taxTreatment",l.sac_code AS "sacCode",l.tax_rate_percent::text AS "taxRatePercent",l.cgst_amount::text AS "cgstAmount",l.sgst_amount::text AS "sgstAmount",l.igst_amount::text AS "igstAmount",l.line_total::text AS "lineTotal",f.prepared_quantity AS "preparedQuantity",f.dispatched_quantity AS "dispatchedQuantity",f.accepted_quantity AS "acceptedQuantity"
    FROM dinex_catering_quote_lines l LEFT JOIN dinex_catering_fulfillments f ON f.quote_line_id=l.id WHERE l.quote_id=$1 ORDER BY l.line_number`, [quoteId]);
  return { ...quote.rows[0], lines: lines.rows };
}

export async function GET(_request: Request, { params }: Context) {
  const actor = await currentUser().catch(() => null);
  if (!actor || !hasPermission(actor, 'catering.view')) return jsonError('Catering booking access required.', 403);
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) return jsonError('Catering booking not found.', 404);
  try {
    const result = await db().query(`${selectQuote} WHERE q.booking_id=$1 ORDER BY q.revision DESC`, [id]);
    const quotes = await Promise.all(result.rows.map((row) => readQuote(db(), row.id)));
    return jsonOk({ quotes: quotes.filter(Boolean) });
  } catch (error) {
    console.error('Catering quote read failed:', error);
    return jsonError('Could not load catering quotes.', 503);
  }
}

export async function POST(request: Request, { params }: Context) {
  if (!sameOrigin(request)) return jsonError('Invalid request origin.', 403);
  const actor = await currentUser().catch(() => null);
  if (!actor || !hasPermission(actor, 'catering.update')) return jsonError('Catering quotation permission required.', 403);
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) return jsonError('Catering booking not found.', 404);
  const client = await db().connect();
  try {
    const body = asRecord(await jsonBodyLimited(request));
    const lines = parseQuoteLines(body.lines);
    const taxNote = optionalText(body.taxNote, 'Tax note', 500);
    const terms = optionalText(body.terms, 'Quote terms', 2000);
    const cancellationTerms = requiredText(body.cancellationTerms, 'Cancellation terms', 1000, 5);
    const cancellationFee = body.cancellationFeeAmount === undefined ? '0' : String(body.cancellationFeeAmount);
    const cancellationTax = body.cancellationFeeTaxAmount === undefined ? '0' : String(body.cancellationFeeTaxAmount);
    const cancellationFeeAmount = amountPaise(cancellationFee, 'Cancellation fee', true);
    const cancellationFeeTaxAmount = amountPaise(cancellationTax, 'Cancellation fee tax', true);
    if (cancellationFeeAmount === BigInt(0) && cancellationFeeTaxAmount !== BigInt(0)) throw new Error('A zero cancellation fee cannot have a tax amount.');
    const suppliedValidity = body.validUntil === undefined || body.validUntil === '' ? null : validDate(body.validUntil, 'Quote expiry date');
    const reason = requiredText(body.reason, 'Reason for issuing this quote', 500, 5);
    const key = idempotencyKey(body.idempotencyKey);
    await client.query('BEGIN');
    if (!(await hasCurrentPermission(client, actor, 'catering.update'))) { await client.query('ROLLBACK'); return jsonError('Catering quotation permission is no longer active.', 403); }
    const booking = await client.query('SELECT id,status FROM dinex_catering_bookings WHERE id=$1 FOR UPDATE', [id]);
    if (!booking.rows[0]) { await client.query('ROLLBACK'); return jsonError('Catering booking not found.', 404); }
    if (['cancelled', 'completed'].includes(booking.rows[0].status)) { await client.query('ROLLBACK'); return jsonError('A cancelled or completed booking cannot receive another quote.', 409); }
    const profile = await client.query(`SELECT gst_registration_status,gstin,supplier_state_code,default_quote_validity_days FROM dinex_business_profile WHERE id=1`);
    const location = await client.query('SELECT venue_state_code FROM dinex_catering_bookings WHERE id=$1', [id]);
    if (profile.rows[0]) validateCateringTaxPolicy(lines, profile.rows[0], location.rows[0]?.venue_state_code ?? null);
    const dates = await client.query(`SELECT current_date::text AS today,COALESCE($1::date,current_date+($2::int))::text AS valid_until`, [suppliedValidity, profile.rows[0]?.default_quote_validity_days ?? null]);
    if (dates.rows[0].valid_until === null) throw new Error('Set the quote expiry date or configure a default quote validity in Settings.');
    if (dates.rows[0].valid_until < dates.rows[0].today) throw new Error('Quote expiry date cannot be before today.');
    const validUntil = dates.rows[0].valid_until as string;
    const hashInput = { bookingId: id, validUntil, cancellationTerms, cancellationFeeAmount: moneyString(cancellationFeeAmount), cancellationFeeTaxAmount: moneyString(cancellationFeeTaxAmount), lines: lines.map((line) => Object.fromEntries(Object.entries(line).map(([key, value]) => [key, typeof value === 'bigint' ? value.toString() : value]))), taxNote, terms };
    const requestHash = stableHash(hashInput);
    const prior = await client.query('SELECT id,request_hash FROM dinex_catering_quotes WHERE idempotency_key=$1 FOR UPDATE', [key]);
    if (prior.rows[0]) {
      if (prior.rows[0].request_hash !== requestHash) { await client.query('ROLLBACK'); return jsonError('This quote key was used for different quote content.', 409); }
      const quote = await readQuote(client, prior.rows[0].id);
      await client.query('COMMIT');
      return jsonOk({ quote, duplicate: true });
    }
    const activeSlots = await client.query('SELECT meal_slot FROM dinex_catering_booking_slots WHERE booking_id=$1', [id]);
    const slotSet = new Set(activeSlots.rows.map((row) => row.meal_slot as string));
    if (!slotSet.size) slotSet.add(booking.rows[0].meal_slot);
    for (const line of lines) if (!cateringSlots.includes(line.mealSlot as typeof cateringSlots[number]) || !slotSet.has(line.mealSlot)) throw new Error(`Quote line ${line.lineNumber} must use one of the booking's meal slots.`);
    const dishIds = [...new Set(lines.flatMap((line) => line.dishId ? [line.dishId] : []))];
    const dishes = dishIds.length ? await client.query('SELECT id,name,local_name FROM dinex_dishes WHERE id=ANY($1::uuid[]) AND active=true', [dishIds]) : { rows: [] };
    const dishMap = new Map(dishes.rows.map((dish) => [dish.id as string, dish]));
    for (const line of lines) if (line.dishId && !dishMap.has(line.dishId)) throw new Error(`Quote line ${line.lineNumber} refers to an unavailable catalogue dish.`);
    const existingQuotes = await client.query(`SELECT id,status FROM dinex_catering_quotes WHERE booking_id=$1 ORDER BY revision DESC`, [id]);
    if (existingQuotes.rows.some((quote) => quote.status === 'accepted')) throw new Error('An accepted quote is locked. An accepted quote cannot be replaced by a new revision.');
    const revision = existingQuotes.rows.length + 1;
    for (const quote of existingQuotes.rows) if (['offered', 'rejected', 'withdrawn'].includes(quote.status)) {
      await client.query(`UPDATE dinex_catering_quotes SET status='superseded' WHERE id=$1`, [quote.id]);
      await client.query(`INSERT INTO dinex_catering_financial_events(booking_id,entity_type,entity_id,actor_user_id,action,reason) VALUES($1,'quote',$2,$3,'superseded','Replaced by a newer quote revision.')`, [id, quote.id, actor.id]);
    }
    const subtotalPaise = lines.reduce((sum, line) => sum + BigInt(line.quantity) * line.unitRatePaise, BigInt(0));
    const taxPaise = lines.reduce((sum, line) => sum + line.taxPaise, BigInt(0));
    const totalPaise = subtotalPaise + taxPaise;
    const quoteInsert = await client.query(`INSERT INTO dinex_catering_quotes(booking_id,revision,status,subtotal,tax_amount,total,tax_note,terms,valid_until,cancellation_terms,cancellation_fee_amount,cancellation_fee_tax_amount,idempotency_key,request_hash,created_by)
      VALUES($1,$2,'offered',$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) RETURNING id`, [id, revision, moneyString(subtotalPaise), moneyString(taxPaise), moneyString(totalPaise), taxNote, terms, validUntil, cancellationTerms, moneyString(cancellationFeeAmount), moneyString(cancellationFeeTaxAmount), key, requestHash, actor.id]);
    const quoteId = quoteInsert.rows[0].id as string;
    for (const line of lines) {
      const dish = line.dishId ? dishMap.get(line.dishId) : null;
      await client.query(`INSERT INTO dinex_catering_quote_lines(quote_id,line_number,dish_id,meal_slot,item_name,local_name,quantity,unit_rate,tax_amount,line_total,tax_treatment,sac_code,tax_rate_percent,cgst_amount,sgst_amount,igst_amount)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)`, [quoteId, line.lineNumber, line.dishId, line.mealSlot, dish?.name ?? line.itemName, dish?.local_name ?? line.localName, line.quantity, moneyString(line.unitRatePaise), moneyString(line.taxPaise), moneyString(line.totalPaise), line.taxTreatment, line.sacCode, line.taxRatePercent, moneyString(line.cgstPaise), moneyString(line.sgstPaise), moneyString(line.igstPaise)]);
    }
    await client.query(`INSERT INTO dinex_catering_financial_events(booking_id,entity_type,entity_id,actor_user_id,action,reason,changes) VALUES($1,'quote',$2,$3,'offered',$4,$5::jsonb)`, [id, quoteId, actor.id, reason, JSON.stringify({ revision, subtotal: moneyString(subtotalPaise), taxAmount: moneyString(taxPaise), total: moneyString(totalPaise), lineCount: lines.length })]);
    const quote = await readQuote(client, quoteId);
    await client.query('COMMIT');
    return jsonOk({ quote, duplicate: false }, 201);
  } catch (error) {
    await client.query('ROLLBACK');
    if (error instanceof Error && error.message === 'PAYLOAD_TOO_LARGE') return jsonError('Request body exceeds the 1 MB limit.', 413);
    const message = error instanceof Error ? error.message : '';
    if (/required|between|characters|valid|greater|whole number|Quote line|meal slot|tax|SAC|GST|state|expiry|cancellation|supported amount|JSON|key/i.test(message)) return jsonError(message, 400);
    if ((error as { code?: string }).code === '23505') return jsonError('A quote revision or request with this reference already exists.', 409);
    if (/accepted quote|cancelled or completed/i.test(message)) return jsonError(message, 409);
    console.error('Catering quote create failed:', error);
    return jsonError('Could not issue catering quote.', 500);
  } finally { client.release(); }
}
