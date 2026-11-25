import { currentUser, db, sameOrigin } from '@/lib/server/auth';
import { hasPermission } from '@/lib/server/permissions';
import { asRecord, jsonBodyLimited, requiredText } from '@/lib/server/operations';
import { jsonError, jsonOk } from '@/lib/server/http';

type Context = { params: Promise<{ id: string }> };
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const stageColumns = { prepared: 'prepared_quantity', dispatched: 'dispatched_quantity', accepted: 'accepted_quantity' } as const;

export async function PATCH(request: Request, { params }: Context) {
  if (!sameOrigin(request)) return jsonError('Invalid request origin.', 403);
  const actor = await currentUser().catch(() => null);
  if (!actor || !hasPermission(actor, 'kitchen.update')) return jsonError('Kitchen quantity update permission required.', 403);
  const { id } = await params;
  if (!uuidPattern.test(id)) return jsonError('Choose a valid kitchen assignment.', 400);
  const client = await db().connect();
  try {
    const body = asRecord(await jsonBodyLimited(request));
    if (typeof body.stage !== 'string' || !Object.hasOwn(stageColumns, body.stage)) return jsonError('Choose prepared, dispatched or accepted quantity.', 400);
    const stage = body.stage as keyof typeof stageColumns;
    const column = stageColumns[stage];
    const quantity = Number(body.quantity);
    if (!Number.isSafeInteger(quantity) || quantity < 0 || quantity > 100000) return jsonError('Quantity must be a whole number from 0 to 100000.', 400);
    const reason = requiredText(body.reason, 'Kitchen update reason', 500, 5);
    await client.query('BEGIN');
    const result = await client.query(`SELECT o.id AS "orderId",o.status,l.id AS "lineId",l.confirmed_quantity AS "confirmedQuantity",
      a.centre_id AS "centreId",a.assigned_quantity AS "assignedQuantity",a.prepared_quantity AS "preparedQuantity",a.dispatched_quantity AS "dispatchedQuantity",a.accepted_quantity AS "acceptedQuantity"
      FROM dinex_hospital_kitchen_allocations a JOIN dinex_hospital_service_order_lines l ON l.id=a.order_line_id
      JOIN dinex_hospital_service_orders o ON o.id=l.order_id WHERE a.id=$1 AND a.active FOR UPDATE OF o,l,a`, [id]);
    if (!result.rows[0]) { await client.query('ROLLBACK'); return jsonError('Active kitchen assignment not found.', 404); }
    const current = result.rows[0];
    if (current.status !== 'confirmed') { await client.query('ROLLBACK'); return jsonError('Kitchen quantities are locked after hospital fulfillment.', 409); }
    if (current[column] === quantity) { await client.query('COMMIT'); return jsonOk({ saved: true, unchanged: true, orderStatus: current.status }); }
    if (stage === 'prepared') {
      if (current.dispatchedQuantity !== null || current.acceptedQuantity !== null) { await client.query('ROLLBACK'); return jsonError('Preparation is locked after dispatch.', 409); }
      const assigned = await client.query('SELECT COALESCE(sum(assigned_quantity),0)::int AS quantity FROM dinex_hospital_kitchen_allocations WHERE order_line_id=$1 AND active', [current.lineId]);
      if (Number(assigned.rows[0].quantity) !== current.confirmedQuantity) { await client.query('ROLLBACK'); return jsonError('Assign the complete confirmed line quantity before recording preparation.', 409); }
      if (quantity > current.assignedQuantity) { await client.query('ROLLBACK'); return jsonError('Prepared quantity cannot exceed the centre assignment.', 400); }
    }
    if (stage === 'dispatched') {
      if (current.preparedQuantity === null) { await client.query('ROLLBACK'); return jsonError('Record prepared quantity before dispatch.', 409); }
      if (current.acceptedQuantity !== null) { await client.query('ROLLBACK'); return jsonError('Dispatch is locked after acceptance.', 409); }
      if (quantity > current.preparedQuantity) { await client.query('ROLLBACK'); return jsonError('Dispatched quantity cannot exceed prepared quantity.', 400); }
    }
    if (stage === 'accepted') {
      if (current.dispatchedQuantity === null) { await client.query('ROLLBACK'); return jsonError('Record dispatch before acceptance.', 409); }
      if (quantity > current.dispatchedQuantity) { await client.query('ROLLBACK'); return jsonError('Accepted quantity cannot exceed dispatched quantity.', 400); }
    }
    await client.query(`UPDATE dinex_hospital_kitchen_allocations SET ${column}=$2,updated_by=$3,updated_at=now() WHERE id=$1`, [id,quantity,actor.id]);
    await client.query(`INSERT INTO dinex_hospital_kitchen_events(order_id,order_line_id,allocation_id,centre_id,actor_user_id,action,reason,changes)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8::jsonb)`, [current.orderId,current.lineId,id,current.centreId,actor.id,stage,reason,JSON.stringify({ before: current[column], after: quantity })]);
    let orderStatus = current.status;
    if (stage === 'accepted') {
      const progress = await client.query(`SELECT l.id,l.confirmed_quantity AS confirmed_quantity,
        COALESCE(sum(a.assigned_quantity) FILTER(WHERE a.active),0)::int AS assigned_quantity,
        COALESCE(sum(a.accepted_quantity) FILTER(WHERE a.active),0)::int AS accepted_quantity,
        COALESCE(bool_and(a.accepted_quantity IS NOT NULL) FILTER(WHERE a.active),true) AS all_accepted
        FROM dinex_hospital_service_order_lines l LEFT JOIN dinex_hospital_kitchen_allocations a ON a.order_line_id=l.id
        WHERE l.order_id=$1 GROUP BY l.id`, [current.orderId]);
      const completed = progress.rows.length > 0 && progress.rows.every((line) => line.confirmed_quantity !== null && Number(line.assigned_quantity) === line.confirmed_quantity && line.all_accepted);
      if (completed) {
        const before = await client.query('SELECT id,fulfilled_quantity FROM dinex_hospital_service_order_lines WHERE order_id=$1 ORDER BY id FOR UPDATE', [current.orderId]);
        await client.query(`UPDATE dinex_hospital_service_order_lines l SET fulfilled_quantity=COALESCE((SELECT sum(a.accepted_quantity) FROM dinex_hospital_kitchen_allocations a WHERE a.order_line_id=l.id AND a.active),0)::int WHERE l.order_id=$1`, [current.orderId]);
        await client.query(`UPDATE dinex_hospital_service_orders SET status='fulfilled',fulfilled_by=$2,fulfilled_at=now(),updated_at=now() WHERE id=$1`, [current.orderId,actor.id]);
        await client.query(`INSERT INTO dinex_hospital_order_events(order_id,actor_user_id,event_type,reason,changes) VALUES($1,$2,'fulfilled',$3,$4::jsonb)`, [current.orderId,actor.id,reason,JSON.stringify({ source: 'kitchen_acceptance', before: before.rows, after: progress.rows.map((line) => ({ lineId: line.id, fulfilledQuantity: line.accepted_quantity })) })]);
        orderStatus = 'fulfilled';
      }
    }
    await client.query('COMMIT');
    return jsonOk({ saved: true, unchanged: false, orderStatus });
  } catch (error) {
    await client.query('ROLLBACK');
    if (error instanceof Error && error.message === 'PAYLOAD_TOO_LARGE') return jsonError('Request body exceeds the 1 MB limit.', 413);
    const message = error instanceof Error ? error.message : '';
    if (/required|between|characters|valid|whole number|quantity|prepared|dispatch|acceptance|fulfilled|assignment|JSON/i.test(message)) return jsonError(message, 400);
    console.error('Hospital kitchen quantity update failed:', error);
    return jsonError('Could not record kitchen quantity.', 500);
  } finally { client.release(); }
}
