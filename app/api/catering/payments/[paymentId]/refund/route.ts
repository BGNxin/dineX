import { currentUser, db, sameOrigin } from '@/lib/server/auth';
import { hasPermission } from '@/lib/server/permissions';
import { asRecord, idempotencyKey, jsonBodyLimited, requiredText, stableHash, validDate } from '@/lib/server/operations';
import { jsonError, jsonOk } from '@/lib/server/http';
import { amountPaise, hasCurrentPermission, moneyString, uuidPattern } from '@/lib/server/catering';
import { lockCashbookAccount } from '@/lib/server/cashbook-account';

type Context = { params: Promise<{ paymentId: string }> };

export async function POST(request: Request, { params }: Context) {
  if (!sameOrigin(request)) return jsonError('Invalid request origin.', 403);
  const actor = await currentUser().catch(() => null);
  if (!actor || !hasPermission(actor, 'payments.refund')) return jsonError('Owner-authorized catering refund permission required.', 403);
  const { paymentId } = await params;
  if (!uuidPattern.test(paymentId)) return jsonError('Catering payment not found.', 404);
  const client = await db().connect();
  try {
    const body = asRecord(await jsonBodyLimited(request));
    const amount = amountPaise(body.amount, 'Refund amount');
    const method = String(body.method);
    if (!['cash', 'upi', 'bank', 'other'].includes(method)) return jsonError('Choose cash, UPI, bank or other refund method.', 400);
    if (typeof body.accountId !== 'string' || !uuidPattern.test(body.accountId)) return jsonError('Choose an active cashbook account for the refund.', 400);
    const occurredOn = validDate(body.occurredOn, 'Refund date');
    const reason = requiredText(body.reason, 'Refund reason', 500, 5);
    const invoiceId = body.invoiceId === undefined || body.invoiceId === '' || body.invoiceId === null ? null : String(body.invoiceId);
    if (invoiceId && !uuidPattern.test(invoiceId)) return jsonError('Choose a valid invoice for this refund.', 400);
    const key = idempotencyKey(body.idempotencyKey);
    const requestHash = stableHash({ paymentId, amount: amount.toString(), method, accountId: body.accountId, occurredOn, reason, invoiceId });
    await client.query('BEGIN');
    if (!(await hasCurrentPermission(client, actor, 'payments.refund'))) { await client.query('ROLLBACK'); return jsonError('Refund permission is no longer active.', 403); }
    const payment = await client.query('SELECT id,booking_id,status FROM dinex_catering_payments WHERE id=$1 FOR UPDATE', [paymentId]);
    if (!payment.rows[0]) { await client.query('ROLLBACK'); return jsonError('Catering payment not found.', 404); }
    if (payment.rows[0].status !== 'posted') { await client.query('ROLLBACK'); return jsonError('Only a posted payment can be refunded.', 409); }
    const prior = await client.query('SELECT id,request_hash FROM dinex_catering_refunds WHERE idempotency_key=$1 FOR UPDATE', [key]);
    if (prior.rows[0]) {
      if (prior.rows[0].request_hash !== requestHash) { await client.query('ROLLBACK'); return jsonError('This refund key was used for different refund details.', 409); }
      await client.query('COMMIT');
      return jsonOk({ refundId: prior.rows[0].id, duplicate: true });
    }
    await lockCashbookAccount(client, body.accountId, method);
    if (invoiceId) {
      const invoice = await client.query('SELECT id FROM dinex_catering_invoices WHERE id=$1 AND booking_id=$2 FOR UPDATE', [invoiceId, payment.rows[0].booking_id]);
      if (!invoice.rows[0]) { await client.query('ROLLBACK'); return jsonError('Refund invoice must belong to the payment booking.', 409); }
    }
    const inserted = await client.query(`INSERT INTO dinex_catering_refunds(payment_id,booking_id,invoice_id,amount,method,account_id,occurred_on,reason,idempotency_key,request_hash,actor_user_id)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING id,'CAT-REF-'||lpad(refund_number::text,6,'0') AS reference`, [paymentId,payment.rows[0].booking_id,invoiceId,moneyString(amount),method,body.accountId,occurredOn,reason,key,requestHash,actor.id]);
    await client.query(`INSERT INTO dinex_catering_financial_events(booking_id,entity_type,entity_id,actor_user_id,action,reason,changes)
      VALUES($1,'refund',$2,$3,'refunded',$4,$5::jsonb)`, [payment.rows[0].booking_id,inserted.rows[0].id,actor.id,reason,JSON.stringify({ paymentId, invoiceId, amount: moneyString(amount), method, occurredOn, accountId: body.accountId })]);
    await client.query('COMMIT');
    return jsonOk({ refundId: inserted.rows[0].id, reference: inserted.rows[0].reference, duplicate: false }, 201);
  } catch (error) {
    await client.query('ROLLBACK');
    if (error instanceof Error && error.message === 'PAYLOAD_TOO_LARGE') return jsonError('Request body exceeds the 1 MB limit.', 413);
    const message = error instanceof Error ? error.message : '';
    if (/required|between|characters|valid|greater|amount|date|JSON|key|account/i.test(message)) return jsonError(message, 400);
    if (/Refund|refund|payment|invoice/i.test(message)) return jsonError(message, 409);
    if ((error as { code?: string }).code === '23505') return jsonError('This refund request was already recorded.', 409);
    console.error('Catering refund failed:', error);
    return jsonError('Could not record the catering refund.', 500);
  } finally { client.release(); }
}
