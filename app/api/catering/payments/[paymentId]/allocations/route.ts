import { currentUser, db, sameOrigin } from '@/lib/server/auth';
import { hasPermission } from '@/lib/server/permissions';
import { asRecord, idempotencyKey, jsonBodyLimited, requiredText, stableHash } from '@/lib/server/operations';
import { jsonError, jsonOk } from '@/lib/server/http';
import { amountPaise, hasCurrentPermission, moneyString, uuidPattern } from '@/lib/server/catering';

type Context = { params: Promise<{ paymentId: string }> };

export async function POST(request: Request, { params }: Context) {
  if (!sameOrigin(request)) return jsonError('Invalid request origin.', 403);
  const actor = await currentUser().catch(() => null);
  if (!actor || !hasPermission(actor, 'payments.record')) return jsonError('Payment allocation permission required.', 403);
  const { paymentId } = await params;
  if (!uuidPattern.test(paymentId)) return jsonError('Catering payment not found.', 404);
  const client = await db().connect();
  try {
    const body = asRecord(await jsonBodyLimited(request));
    const reason = requiredText(body.reason, 'Allocation reason', 500, 5);
    const key = idempotencyKey(body.idempotencyKey);
    if (!Array.isArray(body.allocations) || body.allocations.length < 1 || body.allocations.length > 100) return jsonError('Add one or more invoice allocations.', 400);
    const allocations = body.allocations.map((entry, index) => {
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) throw new Error(`Allocation ${index + 1} is invalid.`);
      const item = entry as Record<string, unknown>;
      if (typeof item.invoiceId !== 'string' || !uuidPattern.test(item.invoiceId)) throw new Error(`Allocation ${index + 1} needs a valid invoice.`);
      return { invoiceId: item.invoiceId, amount: amountPaise(item.amount, `Allocation ${index + 1} amount`) };
    });
    if (new Set(allocations.map((item) => item.invoiceId)).size !== allocations.length) return jsonError('An invoice may appear only once per allocation request.', 400);
    const requestHash = stableHash({ paymentId, reason, allocations: allocations.map((item) => ({ invoiceId: item.invoiceId, amount: item.amount.toString() })).sort((a, b) => a.invoiceId.localeCompare(b.invoiceId)) });
    await client.query('BEGIN');
    if (!(await hasCurrentPermission(client, actor, 'payments.record'))) { await client.query('ROLLBACK'); return jsonError('Payment allocation permission is no longer active.', 403); }
    const payment = await client.query('SELECT id,booking_id,amount,status FROM dinex_catering_payments WHERE id=$1 FOR UPDATE', [paymentId]);
    if (!payment.rows[0]) { await client.query('ROLLBACK'); return jsonError('Catering payment not found.', 404); }
    if (payment.rows[0].status !== 'posted') { await client.query('ROLLBACK'); return jsonError('A reversed payment cannot receive allocations.', 409); }
    const prior = await client.query('SELECT id,request_hash FROM dinex_catering_payment_allocation_batches WHERE idempotency_key=$1 FOR UPDATE', [key]);
    if (prior.rows[0]) {
      if (prior.rows[0].request_hash !== requestHash) { await client.query('ROLLBACK'); return jsonError('This allocation key was used for different details.', 409); }
      await client.query('COMMIT');
      return jsonOk({ allocationBatchId: prior.rows[0].id, duplicate: true });
    }
    const priorTotal = await client.query('SELECT COALESCE(sum(amount),0)::text AS amount FROM dinex_catering_payment_allocations WHERE payment_id=$1', [paymentId]);
    const remaining = amountPaise(payment.rows[0].amount, 'Payment amount', true) - amountPaise(priorTotal.rows[0].amount, 'Previously allocated amount', true);
    const total = allocations.reduce((sum, item) => sum + item.amount, BigInt(0));
    if (total > remaining) throw new Error('Allocations exceed the unallocated deposit or payment balance.');
    const invoiceIds = allocations.map((item) => item.invoiceId).sort();
    const invoices = await client.query('SELECT id FROM dinex_catering_invoices WHERE id=ANY($1::uuid[]) AND booking_id=$2 ORDER BY id FOR UPDATE', [invoiceIds, payment.rows[0].booking_id]);
    if (invoices.rowCount !== invoiceIds.length) throw new Error('Every allocation must refer to an invoice for this booking.');
    for (const item of allocations) {
      const balance = await client.query(`SELECT GREATEST(i.total-COALESCE(c.amount,0)-COALESCE(a.amount,0),0)::text AS outstanding FROM dinex_catering_invoices i
        LEFT JOIN LATERAL(SELECT sum(amount) AS amount FROM dinex_catering_credit_notes WHERE invoice_id=i.id) c ON true
        LEFT JOIN LATERAL(SELECT sum(x.amount) AS amount FROM dinex_catering_payment_allocations x JOIN dinex_catering_payments p ON p.id=x.payment_id WHERE x.invoice_id=i.id AND p.status='posted') a ON true WHERE i.id=$1`, [item.invoiceId]);
      if (item.amount > amountPaise(balance.rows[0]?.outstanding, 'Invoice outstanding', true)) throw new Error('An allocation cannot exceed invoice outstanding.');
    }
    const batch = await client.query(`INSERT INTO dinex_catering_payment_allocation_batches(payment_id,idempotency_key,request_hash,created_by) VALUES($1,$2,$3,$4) RETURNING id`, [paymentId, key, requestHash, actor.id]);
    for (const item of allocations) {
      await client.query(`INSERT INTO dinex_catering_payment_allocations(payment_id,invoice_id,batch_id,amount,created_by) VALUES($1,$2,$3,$4,$5)`, [paymentId, item.invoiceId, batch.rows[0].id, moneyString(item.amount), actor.id]);
      await client.query(`INSERT INTO dinex_catering_financial_events(booking_id,entity_type,entity_id,actor_user_id,action,reason,changes) VALUES($1,'allocation',$2,$3,'allocated',$4,$5::jsonb)`, [payment.rows[0].booking_id, paymentId, actor.id, reason, JSON.stringify({ invoiceId: item.invoiceId, amount: moneyString(item.amount), batchId: batch.rows[0].id })]);
    }
    await client.query('COMMIT');
    return jsonOk({ allocationBatchId: batch.rows[0].id, duplicate: false }, 201);
  } catch (error) {
    await client.query('ROLLBACK');
    if (error instanceof Error && error.message === 'PAYLOAD_TOO_LARGE') return jsonError('Request body exceeds the 1 MB limit.', 413);
    const message = error instanceof Error ? error.message : '';
    if (/exceed|invoice|booking|payment|allocated|different/i.test(message)) return jsonError(message, 409);
    if (/required|between|characters|valid|greater|amount|whole number|allocation|key|JSON/i.test(message)) return jsonError(message, 400);
    console.error('Catering payment allocation failed:', error);
    return jsonError('Could not allocate catering payment.', 500);
  } finally { client.release(); }
}
