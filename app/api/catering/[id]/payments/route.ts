import { currentUser, db, sameOrigin } from '@/lib/server/auth';
import type { PoolClient, Pool } from 'pg';
import { hasPermission } from '@/lib/server/permissions';
import { asRecord, idempotencyKey, jsonBodyLimited, optionalText, requiredText, stableHash, validDate } from '@/lib/server/operations';
import { jsonError, jsonOk } from '@/lib/server/http';
import { amountPaise, hasCurrentPermission, moneyString, uuidPattern } from '@/lib/server/catering';
import { lockCashbookAccount } from '@/lib/server/cashbook-account';

type Context = { params: Promise<{ id: string }> };

const paymentSelect = `SELECT p.id,'CAT-PAY-'||lpad(p.payment_number::text,6,'0') AS reference,p.amount::text AS amount,p.method,
  p.reference AS "externalReference",p.note,p.occurred_on::text AS "occurredOn",p.status,p.posted_at AS "postedAt",u.display_name AS "postedByName",
  COALESCE((SELECT sum(a.amount) FROM dinex_catering_payment_allocations a WHERE a.payment_id=p.id),0)::text AS "allocatedAmount",
  CASE WHEN p.status='posted' THEN p.amount-COALESCE((SELECT sum(a.amount) FROM dinex_catering_payment_allocations a WHERE a.payment_id=p.id),0)-COALESCE((SELECT sum(r.amount) FROM dinex_catering_refunds r WHERE r.payment_id=p.id AND r.invoice_id IS NULL),0) ELSE 0 END::text AS "availableAdvance",
  COALESCE((SELECT sum(r.amount) FROM dinex_catering_refunds r WHERE r.payment_id=p.id),0)::text AS "refundedAmount",
  EXISTS(SELECT 1 FROM dinex_catering_payment_reversals r WHERE r.payment_id=p.id) AS reversed,
  (SELECT r.reason FROM dinex_catering_payment_reversals r WHERE r.payment_id=p.id) AS "reversalReason"
  FROM dinex_catering_payments p LEFT JOIN dinex_users u ON u.id=p.posted_by`;

async function readPayment(client: Pool | PoolClient, paymentId: string) {
  const payment = await client.query(`${paymentSelect} WHERE p.id=$1`, [paymentId]);
  if (!payment.rows[0]) return null;
  const allocations = await client.query(`SELECT a.id,a.invoice_id AS "invoiceId",'CAT-INV-'||lpad(i.invoice_number::text,6,'0') AS "invoiceReference",a.amount::text AS amount,a.created_at AS "createdAt",u.display_name AS "createdByName"
    FROM dinex_catering_payment_allocations a JOIN dinex_catering_invoices i ON i.id=a.invoice_id LEFT JOIN dinex_users u ON u.id=a.created_by WHERE a.payment_id=$1 ORDER BY a.created_at,a.id`, [paymentId]);
  const refunds = await client.query(`SELECT r.id,'CAT-REF-'||lpad(r.refund_number::text,6,'0') AS reference,r.invoice_id AS "invoiceId",r.amount::text AS amount,r.method,r.occurred_on::text AS "occurredOn",r.reason,r.created_at AS "createdAt",u.display_name AS "actorName" FROM dinex_catering_refunds r LEFT JOIN dinex_users u ON u.id=r.actor_user_id WHERE r.payment_id=$1 ORDER BY r.created_at DESC`, [paymentId]);
  return { ...payment.rows[0], allocations: allocations.rows, refunds: refunds.rows };
}

export async function GET(_request: Request, { params }: Context) {
  const actor = await currentUser().catch(() => null);
  if (!actor || (!hasPermission(actor, 'payments.view') && !hasPermission(actor, 'payments.record'))) return jsonError('Catering payment access required.', 403);
  const { id } = await params;
  if (!uuidPattern.test(id)) return jsonError('Catering booking not found.', 404);
  try {
    const rows = await db().query('SELECT id FROM dinex_catering_payments WHERE booking_id=$1 ORDER BY posted_at DESC LIMIT 100', [id]);
    const payments = await Promise.all(rows.rows.map((row) => readPayment(db(), row.id)));
    const [invoiceSummary, paymentSummary] = await Promise.all([
      db().query(`SELECT COALESCE(sum(i.total-COALESCE(c.amount,0)),0)::text AS invoiced,
        COALESCE(sum(GREATEST(i.total-COALESCE(c.amount,0)-COALESCE(a.amount,0)+COALESCE(r.amount,0),0)),0)::text AS outstanding
        FROM dinex_catering_invoices i
        LEFT JOIN LATERAL(SELECT sum(amount) AS amount FROM dinex_catering_credit_notes WHERE invoice_id=i.id) c ON true
        LEFT JOIN LATERAL(SELECT sum(x.amount) AS amount FROM dinex_catering_payment_allocations x JOIN dinex_catering_payments p ON p.id=x.payment_id WHERE x.invoice_id=i.id AND p.status='posted') a ON true
        LEFT JOIN LATERAL(SELECT sum(x.amount) AS amount FROM dinex_catering_refunds x WHERE x.invoice_id=i.id) r ON true
        WHERE i.booking_id=$1`, [id]),
      db().query(`SELECT COALESCE(sum(p.amount-COALESCE(r.amount,0)) FILTER(WHERE p.status='posted'),0)::text AS collected,
        COALESCE(sum(p.amount-COALESCE(a.amount,0)-COALESCE(ur.amount,0)) FILTER(WHERE p.status='posted'),0)::text AS advance
        FROM dinex_catering_payments p LEFT JOIN LATERAL(SELECT sum(amount) AS amount FROM dinex_catering_payment_allocations WHERE payment_id=p.id) a ON true
        LEFT JOIN LATERAL(SELECT sum(amount) AS amount FROM dinex_catering_refunds WHERE payment_id=p.id) r ON true
        LEFT JOIN LATERAL(SELECT sum(amount) AS amount FROM dinex_catering_refunds WHERE payment_id=p.id AND invoice_id IS NULL) ur ON true WHERE p.booking_id=$1`, [id]),
    ]);
    return jsonOk({ payments: payments.filter(Boolean), balances: { ...invoiceSummary.rows[0], ...paymentSummary.rows[0] } });
  } catch (error) {
    console.error('Catering payment list failed:', error);
    return jsonError('Could not load catering payments.', 503);
  }
}

export async function POST(request: Request, { params }: Context) {
  if (!sameOrigin(request)) return jsonError('Invalid request origin.', 403);
  const actor = await currentUser().catch(() => null);
  if (!actor || !hasPermission(actor, 'payments.record')) return jsonError('Catering payment recording permission required.', 403);
  const { id } = await params;
  if (!uuidPattern.test(id)) return jsonError('Catering booking not found.', 404);
  const client = await db().connect();
  try {
    const body = asRecord(await jsonBodyLimited(request));
    const amount = amountPaise(body.amount, 'Payment amount');
    if (typeof body.accountId !== 'string' || !uuidPattern.test(body.accountId)) return jsonError('Choose an active cashbook account.', 400);
    if (!['cash', 'upi', 'bank', 'other'].includes(String(body.method))) return jsonError('Choose cash, UPI, bank or other payment method.', 400);
    const occurredOn = validDate(body.occurredOn, 'Payment date');
    const reference = optionalText(body.reference, 'External payment reference', 160);
    const note = requiredText(body.note, 'Payment description', 500, 3);
    const key = idempotencyKey(body.idempotencyKey);
    const allocations = body.allocations === undefined ? [] : body.allocations;
    if (!Array.isArray(allocations) || allocations.length > 100) return jsonError('Payment allocations must be a list of at most 100 invoices.', 400);
    const parsed = allocations.map((entry, index) => {
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) throw new Error(`Allocation ${index + 1} is invalid.`);
      const item = entry as Record<string, unknown>;
      if (typeof item.invoiceId !== 'string' || !uuidPattern.test(item.invoiceId)) throw new Error(`Allocation ${index + 1} needs a valid invoice.`);
      return { invoiceId: item.invoiceId, amountPaise: amountPaise(item.amount, `Allocation ${index + 1} amount`) };
    });
    if (new Set(parsed.map((item) => item.invoiceId)).size !== parsed.length) return jsonError('Each invoice may appear once in a payment allocation request.', 400);
    const allocatedPaise = parsed.reduce((sum, item) => sum + item.amountPaise, BigInt(0));
    if (allocatedPaise > amount) return jsonError('Allocated amounts cannot exceed the payment amount; the remainder will remain an advance.', 400);
    const requestHash = stableHash({ bookingId: id, amount: amount.toString(), accountId: body.accountId, method: body.method, occurredOn, reference, note, allocations: parsed.map((item) => ({ invoiceId: item.invoiceId, amount: item.amountPaise.toString() })).sort((a, b) => a.invoiceId.localeCompare(b.invoiceId)) });
    await client.query('BEGIN');
    if (!(await hasCurrentPermission(client, actor, 'payments.record'))) { await client.query('ROLLBACK'); return jsonError('Payment permission is no longer active.', 403); }
    const booking = await client.query('SELECT id,status FROM dinex_catering_bookings WHERE id=$1 FOR UPDATE', [id]);
    if (!booking.rows[0]) { await client.query('ROLLBACK'); return jsonError('Catering booking not found.', 404); }
    if (!['confirmed', 'completed'].includes(booking.rows[0].status)) { await client.query('ROLLBACK'); return jsonError('Record deposits and collections only for confirmed or completed bookings.', 409); }
    const prior = await client.query('SELECT id,request_hash FROM dinex_catering_payments WHERE idempotency_key=$1 FOR UPDATE', [key]);
    if (prior.rows[0]) {
      if (prior.rows[0].request_hash !== requestHash) { await client.query('ROLLBACK'); return jsonError('This payment key was used for different payment details.', 409); }
      const payment = await readPayment(client, prior.rows[0].id);
      await client.query('COMMIT');
      return jsonOk({ payment, duplicate: true });
    }
    await lockCashbookAccount(client, body.accountId, body.method);
    if (parsed.length) await verifyAllocations(client, id, parsed);
    const inserted = await client.query(`INSERT INTO dinex_catering_payments(booking_id,amount,method,account_id,reference,note,occurred_on,idempotency_key,request_hash,posted_by)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id`, [id, moneyString(amount), body.method, body.accountId, reference || null, note, occurredOn, key, requestHash, actor.id]);
    const paymentId = inserted.rows[0].id as string;
    if (parsed.length) await insertAllocations(client, id, paymentId, actor.id, parsed, key, requestHash);
    await client.query(`INSERT INTO dinex_catering_financial_events(booking_id,entity_type,entity_id,actor_user_id,action,reason,changes) VALUES($1,'payment',$2,$3,'posted',$4,$5::jsonb)`, [id, paymentId, actor.id, note, JSON.stringify({ amount: moneyString(amount), method: body.method, occurredOn, allocatedAmount: moneyString(allocatedPaise), advanceAmount: moneyString(amount - allocatedPaise) })]);
    const payment = await readPayment(client, paymentId);
    await client.query('COMMIT');
    return jsonOk({ payment, duplicate: false }, 201);
  } catch (error) {
    await client.query('ROLLBACK');
    if (error instanceof Error && error.message === 'PAYLOAD_TOO_LARGE') return jsonError('Request body exceeds the 1 MB limit.', 413);
    const message = error instanceof Error ? error.message : '';
    if (/required|between|characters|valid|greater|amount|whole number|Allocation|account|method|date|JSON|key/i.test(message)) return jsonError(message, 400);
    if (/outstanding|issued invoice|booking|allocation|different payment/i.test(message)) return jsonError(message, 409);
    if ((error as { code?: string }).code === '23505') return jsonError('This payment request was already recorded.', 409);
    console.error('Catering payment create failed:', error);
    return jsonError('Could not record catering payment.', 500);
  } finally { client.release(); }
}

async function verifyAllocations(client: PoolClient, bookingId: string, allocations: { invoiceId: string; amountPaise: bigint }[]) {
  const ids = allocations.map((item) => item.invoiceId).sort();
  const invoices = await client.query(`SELECT i.id,i.total,i.booking_id FROM dinex_catering_invoices i WHERE i.id=ANY($1::uuid[]) AND i.booking_id=$2 ORDER BY i.id FOR UPDATE`, [ids, bookingId]);
  if (invoices.rowCount !== ids.length) throw new Error('Allocations must refer to issued invoices for this booking.');
  for (const item of allocations) {
    const invoice = invoices.rows.find((row) => row.id === item.invoiceId);
      const balance = await client.query(`SELECT GREATEST(i.total-COALESCE(c.amount,0)-COALESCE(a.amount,0)+COALESCE(r.amount,0),0)::text AS outstanding
      FROM dinex_catering_invoices i
      LEFT JOIN LATERAL(SELECT sum(amount) AS amount FROM dinex_catering_credit_notes WHERE invoice_id=i.id) c ON true
      LEFT JOIN LATERAL(SELECT sum(x.amount) AS amount FROM dinex_catering_payment_allocations x JOIN dinex_catering_payments p ON p.id=x.payment_id WHERE x.invoice_id=i.id AND p.status='posted') a ON true
      LEFT JOIN LATERAL(SELECT sum(amount) AS amount FROM dinex_catering_refunds WHERE invoice_id=i.id) r ON true WHERE i.id=$1`, [item.invoiceId]);
    if (!invoice || item.amountPaise > amountPaise(balance.rows[0]?.outstanding, 'Invoice outstanding', true)) throw new Error('An allocation cannot exceed its invoice outstanding balance.');
  }
}

async function insertAllocations(client: PoolClient, bookingId: string, paymentId: string, actorId: string, allocations: { invoiceId: string; amountPaise: bigint }[], key: string, requestHash: string) {
  const batch = await client.query(`INSERT INTO dinex_catering_payment_allocation_batches(payment_id,idempotency_key,request_hash,created_by) VALUES($1,$2,$3,$4) RETURNING id`, [paymentId, `ALLOC-${key}`, requestHash, actorId]);
  const batchId = batch.rows[0].id;
  for (const item of allocations) {
    await client.query(`INSERT INTO dinex_catering_payment_allocations(payment_id,invoice_id,batch_id,amount,created_by) VALUES($1,$2,$3,$4,$5)`, [paymentId, item.invoiceId, batchId, moneyString(item.amountPaise), actorId]);
    await client.query(`INSERT INTO dinex_catering_financial_events(booking_id,entity_type,entity_id,actor_user_id,action,reason,changes) VALUES($1,'allocation',$2,$3,'allocated','Payment allocation recorded.',$4::jsonb)`, [bookingId, paymentId, actorId, JSON.stringify({ invoiceId: item.invoiceId, amount: moneyString(item.amountPaise) })]);
  }
}
