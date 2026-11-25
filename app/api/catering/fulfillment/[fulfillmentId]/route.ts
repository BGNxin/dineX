import { currentUser, db, sameOrigin } from '@/lib/server/auth';
import { hasPermission } from '@/lib/server/permissions';
import { asRecord, jsonBodyLimited, requiredText } from '@/lib/server/operations';
import { jsonError, jsonOk } from '@/lib/server/http';
import { hasCurrentPermission, uuidPattern } from '@/lib/server/catering';

type Context = { params: Promise<{ fulfillmentId: string }> };

export async function PATCH(request: Request, { params }: Context) {
  if (!sameOrigin(request)) return jsonError('Invalid request origin.', 403);
  const actor = await currentUser().catch(() => null);
  if (!actor || !hasPermission(actor, 'kitchen.update')) return jsonError('Kitchen update permission required.', 403);
  const { fulfillmentId } = await params;
  if (!uuidPattern.test(fulfillmentId)) return jsonError('Catering kitchen line not found.', 404);
  const client = await db().connect();
  try {
    const body = asRecord(await jsonBodyLimited(request));
    const stage = body.stage;
    if (!['prepared', 'dispatched', 'accepted'].includes(String(stage))) return jsonError('Choose prepared, dispatched or accepted.', 400);
    const quantity = Number(body.quantity);
    if (!Number.isSafeInteger(quantity) || quantity < 0 || quantity > 100000) return jsonError('Kitchen quantity must be a whole number from 0 to 100000.', 400);
    const reason = requiredText(body.reason, 'Kitchen update reason', 500, 5);
    await client.query('BEGIN');
    if (!(await hasCurrentPermission(client, actor, 'kitchen.update'))) { await client.query('ROLLBACK'); return jsonError('Kitchen update permission is no longer active.', 403); }
    const selected = await client.query('SELECT booking_id FROM dinex_catering_fulfillments WHERE id=$1', [fulfillmentId]);
    if (!selected.rows[0]) { await client.query('ROLLBACK'); return jsonError('Catering kitchen line not found.', 404); }
    const booking = await client.query('SELECT id,status FROM dinex_catering_bookings WHERE id=$1 FOR UPDATE', [selected.rows[0].booking_id]);
    if (!booking.rows[0] || booking.rows[0].status !== 'confirmed') { await client.query('ROLLBACK'); return jsonError('Kitchen quantities can be changed only for a confirmed event booking.', 409); }
    const fulfillment = await client.query(`SELECT f.*,q.status AS quote_status FROM dinex_catering_fulfillments f JOIN dinex_catering_quote_lines l ON l.id=f.quote_line_id JOIN dinex_catering_quotes q ON q.id=l.quote_id WHERE f.id=$1 FOR UPDATE OF f`, [fulfillmentId]);
    const before = fulfillment.rows[0];
    if (before.quote_status !== 'accepted') { await client.query('ROLLBACK'); return jsonError('Kitchen work requires an accepted quote.', 409); }
    const after = { prepared_quantity: before.prepared_quantity as number | null, dispatched_quantity: before.dispatched_quantity as number | null, accepted_quantity: before.accepted_quantity as number | null };
    if (stage === 'prepared') after.prepared_quantity = quantity;
    if (stage === 'dispatched') after.dispatched_quantity = quantity;
    if (stage === 'accepted') after.accepted_quantity = quantity;
    if (quantity > Number(before.planned_quantity)) throw new Error('Kitchen quantity cannot exceed the quoted plan.');
    if (after.dispatched_quantity !== null && after.prepared_quantity !== null && after.dispatched_quantity > after.prepared_quantity) throw new Error('Dispatched quantity cannot exceed the prepared quantity. Correct later stages first.');
    if (after.accepted_quantity !== null && after.dispatched_quantity !== null && after.accepted_quantity > after.dispatched_quantity) throw new Error('Accepted quantity cannot exceed the dispatched quantity. Correct later stages first.');
    await client.query(`UPDATE dinex_catering_fulfillments SET prepared_quantity=$2,dispatched_quantity=$3,accepted_quantity=$4,updated_by=$5,updated_at=now() WHERE id=$1`, [fulfillmentId, after.prepared_quantity, after.dispatched_quantity, after.accepted_quantity, actor.id]);
    await client.query(`INSERT INTO dinex_catering_fulfillment_events(booking_id,fulfillment_id,actor_user_id,action,reason,before_values,after_values)
      VALUES($1,$2,$3,$4,$5,$6::jsonb,$7::jsonb)`, [booking.rows[0].id, fulfillmentId, actor.id, stage, reason, JSON.stringify({ prepared: before.prepared_quantity, dispatched: before.dispatched_quantity, accepted: before.accepted_quantity }), JSON.stringify({ prepared: after.prepared_quantity, dispatched: after.dispatched_quantity, accepted: after.accepted_quantity })]);
    await client.query('COMMIT');
    return jsonOk({ fulfillmentId, ...after, plannedQuantity: before.planned_quantity });
  } catch (error) {
    await client.query('ROLLBACK');
    if (error instanceof Error && error.message === 'PAYLOAD_TOO_LARGE') return jsonError('Request body exceeds the 1 MB limit.', 413);
    const message = error instanceof Error ? error.message : '';
    if (/booking|quote|exceed/i.test(message)) return jsonError(message, 409);
    if (/required|between|characters|valid|whole number|quantity|JSON/i.test(message)) return jsonError(message, 400);
    console.error('Catering kitchen update failed:', error);
    return jsonError('Could not save catering kitchen quantity.', 500);
  } finally { client.release(); }
}
