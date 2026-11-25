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
    if (!['draft', 'confirmed'].includes(order.rows[0].status)) { await client.query('ROLLBACK'); return jsonError('Only draft or confirmed hospital orders can be cancelled before fulfilment.', 409); }
    const invoiced = await client.query('SELECT 1 FROM dinex_hospital_invoice_lines WHERE hospital_order_id=$1 LIMIT 1', [id]);
    if (invoiced.rowCount) { await client.query('ROLLBACK'); return jsonError('An invoiced hospital order cannot be cancelled; correct the financial record through the billing workflow.', 409); }
    const allocations = await client.query(`SELECT a.id,a.order_line_id AS "orderLineId",a.centre_id AS "centreId",a.assigned_quantity AS "assignedQuantity",
      a.prepared_quantity AS "preparedQuantity",a.dispatched_quantity AS "dispatchedQuantity",a.accepted_quantity AS "acceptedQuantity"
      FROM dinex_hospital_kitchen_allocations a JOIN dinex_hospital_service_order_lines l ON l.id=a.order_line_id
      WHERE l.order_id=$1 AND a.active ORDER BY a.id FOR UPDATE OF a`, [id]);
    if (allocations.rows.some((allocation) => allocation.preparedQuantity !== null || allocation.dispatchedQuantity !== null || allocation.acceptedQuantity !== null)) {
      await client.query('ROLLBACK');
      return jsonError('A hospital order cannot be cancelled after kitchen work has started.', 409);
    }
    for (const allocation of allocations.rows) {
      await client.query('UPDATE dinex_hospital_kitchen_allocations SET active=false,updated_by=$2,updated_at=now() WHERE id=$1', [allocation.id, actor.id]);
      await client.query(`INSERT INTO dinex_hospital_kitchen_events(order_id,order_line_id,allocation_id,centre_id,actor_user_id,action,reason,changes)
        VALUES($1,$2,$3,$4,$5,'cancelled',$6,$7::jsonb)`, [id,allocation.orderLineId,allocation.id,allocation.centreId,actor.id,reason,JSON.stringify({ before: { assignedQuantity: allocation.assignedQuantity, active: true }, after: { active: false } })]);
    }
    await client.query(`UPDATE dinex_hospital_service_orders SET status='cancelled',updated_at=now() WHERE id=$1`, [id]);
    await client.query(`INSERT INTO dinex_hospital_order_events(order_id,actor_user_id,event_type,reason) VALUES($1,$2,'cancelled',$3)`, [id, actor.id, reason]);
    await client.query('COMMIT');
    return jsonOk({ cancelled: true, kitchenAssignmentsCancelled: allocations.rowCount });
  } catch (error) {
    await client.query('ROLLBACK');
    if (error instanceof Error && error.message === 'PAYLOAD_TOO_LARGE') return jsonError('Request body exceeds the 1 MB limit.', 413);
    const message = error instanceof Error ? error.message : '';
    if (/required|between|characters|JSON/i.test(message)) return jsonError(message, 400);
    console.error('Hospital meal cancellation failed:', error);
    return jsonError('Could not cancel hospital meal order.', 500);
  } finally { client.release(); }
}
