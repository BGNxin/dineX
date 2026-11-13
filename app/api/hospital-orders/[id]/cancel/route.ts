import { db, currentUser, sameOrigin } from '@/lib/server/auth';
import { hasPermission } from '@/lib/server/permissions';
import { asRecord, jsonBodyLimited, requiredText } from '@/lib/server/operations';
import { jsonError, jsonOk } from '@/lib/server/http';

type Context = { params: Promise<{ id: string }> };

export async function POST(request: Request, { params }: Context) {
  if (!sameOrigin(request)) return jsonError('Invalid request origin.', 403);
  const actor = await currentUser().catch(() => null);
  if (!actor || !hasPermission(actor, 'catering.cancel')) return jsonError('Hospital meal order cancellation permission required.', 403);
  const { id } = await params;
  const client = await db().connect();
  try {
    const body = asRecord(await jsonBodyLimited(request));
    const reason = requiredText(body.reason, 'Cancellation reason', 500, 5);
    await client.query('BEGIN');
    const order = await client.query('SELECT status FROM dinex_hospital_service_orders WHERE id=$1 FOR UPDATE', [id]);
    if (!order.rows[0]) { await client.query('ROLLBACK'); return jsonError('Hospital meal order not found.', 404); }
    if (order.rows[0].status !== 'draft') { await client.query('ROLLBACK'); return jsonError('Only draft hospital orders can be cancelled until post-confirmation rules are agreed.', 409); }
    await client.query(`UPDATE dinex_hospital_service_orders SET status='cancelled',updated_at=now() WHERE id=$1`, [id]);
    await client.query(`INSERT INTO dinex_hospital_order_events(order_id,actor_user_id,event_type,reason) VALUES($1,$2,'cancelled',$3)`, [id, actor.id, reason]);
    await client.query('COMMIT');
    return jsonOk({ cancelled: true });
  } catch (error) {
    await client.query('ROLLBACK');
    if (error instanceof Error && error.message === 'PAYLOAD_TOO_LARGE') return jsonError('Request body exceeds the 1 MB limit.', 413);
    const message = error instanceof Error ? error.message : '';
    if (/required|between|characters|JSON/i.test(message)) return jsonError(message, 400);
    console.error('Hospital meal cancellation failed:', error);
    return jsonError('Could not cancel hospital meal order.', 500);
  } finally { client.release(); }
}
