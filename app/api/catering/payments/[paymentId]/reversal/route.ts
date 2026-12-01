import { currentUser, db, sameOrigin } from '@/lib/server/auth';
import { hasPermission } from '@/lib/server/permissions';
import { asRecord, jsonBodyLimited, requiredText } from '@/lib/server/operations';
import { jsonError, jsonOk } from '@/lib/server/http';
import { hasCurrentPermission, uuidPattern } from '@/lib/server/catering';

type Context = { params: Promise<{ paymentId: string }> };

export async function POST(request: Request, { params }: Context) {
  if (!sameOrigin(request)) return jsonError('Invalid request origin.', 403);
  const actor = await currentUser().catch(() => null);
  if (!actor || !hasPermission(actor, 'payments.reverse')) return jsonError('Owner-authorized payment reversal permission required.', 403);
  const { paymentId } = await params;
  if (!uuidPattern.test(paymentId)) return jsonError('Catering payment not found.', 404);
  const client = await db().connect();
  try {
    const body = asRecord(await jsonBodyLimited(request));
    const reason = requiredText(body.reason, 'Reversal reason', 500, 5);
    await client.query('BEGIN');
    if (!(await hasCurrentPermission(client, actor, 'payments.reverse'))) { await client.query('ROLLBACK'); return jsonError('Payment reversal permission is no longer active.', 403); }
    const payment = await client.query('SELECT id,booking_id,status FROM dinex_catering_payments WHERE id=$1 FOR UPDATE', [paymentId]);
    if (!payment.rows[0]) { await client.query('ROLLBACK'); return jsonError('Catering payment not found.', 404); }
    if (payment.rows[0].status !== 'posted') { await client.query('ROLLBACK'); return jsonError('This catering payment has already been reversed.', 409); }
    await client.query('INSERT INTO dinex_catering_payment_reversals(payment_id,actor_user_id,reason) VALUES($1,$2,$3)', [paymentId, actor.id, reason]);
    await client.query("UPDATE dinex_catering_payments SET status='reversed' WHERE id=$1", [paymentId]);
    await client.query(`INSERT INTO dinex_catering_financial_events(booking_id,entity_type,entity_id,actor_user_id,action,reason) VALUES($1,'payment',$2,$3,'reversed',$4)`, [payment.rows[0].booking_id, paymentId, actor.id, reason]);
    await client.query('COMMIT');
    return jsonOk({ paymentId, reversed: true });
  } catch (error) {
    await client.query('ROLLBACK');
    if (error instanceof Error && error.message === 'PAYLOAD_TOO_LARGE') return jsonError('Request body exceeds the 1 MB limit.', 413);
    const message = error instanceof Error ? error.message : '';
    if (/required|between|characters|JSON/i.test(message)) return jsonError(message, 400);
    console.error('Catering payment reversal failed:', error);
    return jsonError('Could not reverse catering payment.', 500);
  } finally { client.release(); }
}
