import { currentUser, db } from '@/lib/server/auth';
import { hasPermission } from '@/lib/server/permissions';
import { offsetFrom, pageResult, validDate } from '@/lib/server/operations';
import { jsonError, jsonOk } from '@/lib/server/http';

export async function GET(request: Request) {
  const actor = await currentUser().catch(() => null);
  if (!actor || !hasPermission(actor, 'kitchen.view')) return jsonError('Kitchen access required.', 403);
  const params = new URL(request.url).searchParams;
  const rawDate = params.get('serviceDate');
  let serviceDate: string | null = null;
  if (rawDate) { try { serviceDate = validDate(rawDate, 'Service date'); } catch (error) { return jsonError(error instanceof Error ? error.message : 'Invalid service date.', 400); } }
  const status = params.get('status') ?? 'confirmed';
  if (!['confirmed', 'fulfilled'].includes(status)) return jsonError('Choose confirmed or fulfilled kitchen orders.', 400);
  const offset = offsetFrom(params.get('offset'));
  const query = params.get('q')?.trim().slice(0, 100) ?? '';
  const values: unknown[] = [status];
  const clauses = ['o.status=$1'];
  if (serviceDate) { values.push(serviceDate); clauses.push(`o.service_date=$${values.length}`); }
  if (query) { values.push(`%${query.replace(/[\\%_]/g, '\\$&')}%`); clauses.push(`(h.name ILIKE $${values.length} ESCAPE '\\' OR EXISTS(SELECT 1 FROM dinex_hospital_service_order_lines l WHERE l.order_id=o.id AND l.description ILIKE $${values.length} ESCAPE '\\'))`); }
  values.push(51, offset);
  try {
    const pool = db();
    const selected = await pool.query(`SELECT o.id,o.hospital_id AS "hospitalId",h.name AS "hospitalName",o.service_date::text AS "serviceDate",o.meal_slot AS "mealSlot",o.status,o.note,o.confirmed_at AS "confirmedAt",o.fulfilled_at AS "fulfilledAt"
      FROM dinex_hospital_service_orders o JOIN dinex_hospitals h ON h.id=o.hospital_id WHERE ${clauses.join(' AND ')}
      ORDER BY o.service_date,o.meal_slot,h.name LIMIT $${values.length - 1} OFFSET $${values.length}`, values);
    const page = pageResult(selected.rows, offset);
    const orders = page.rows.slice(0, 50);
    if (!orders.length) return jsonOk({ orders, hasMore: page.hasMore, nextOffset: page.nextOffset });
    const orderIds = orders.map((order) => order.id);
    const linesResult = await pool.query(`SELECT id,order_id AS "orderId",description,requested_quantity AS "requestedQuantity",confirmed_quantity AS "confirmedQuantity",fulfilled_quantity AS "fulfilledQuantity"
      FROM dinex_hospital_service_order_lines WHERE order_id=ANY($1::uuid[]) ORDER BY order_id,id`, [orderIds]);
    const lineIds = linesResult.rows.map((line) => line.id);
    const [allocationsResult, eventsResult] = lineIds.length ? await Promise.all([
      pool.query(`SELECT a.id,a.order_line_id AS "orderLineId",a.centre_id AS "centreId",c.name AS "centreName",a.assigned_quantity AS "assignedQuantity",a.prepared_quantity AS "preparedQuantity",a.dispatched_quantity AS "dispatchedQuantity",a.accepted_quantity AS "acceptedQuantity",a.active,a.updated_at AS "updatedAt"
        FROM dinex_hospital_kitchen_allocations a JOIN dinex_kitchen_centres c ON c.id=a.centre_id WHERE a.order_line_id=ANY($1::uuid[]) ORDER BY c.name,a.created_at`, [lineIds]),
      pool.query(`SELECT e.id,e.order_id AS "orderId",e.action,e.reason,e.changes,e.created_at AS "createdAt",u.display_name AS "actorName",c.name AS "centreName"
        FROM dinex_hospital_kitchen_events e LEFT JOIN dinex_users u ON u.id=e.actor_user_id LEFT JOIN dinex_kitchen_centres c ON c.id=e.centre_id WHERE e.order_id=ANY($1::uuid[]) ORDER BY e.created_at DESC,e.id DESC`, [orderIds]),
    ]) : [{ rows: [] }, { rows: [] }];
    const allocations = new Map<string, unknown[]>();
    for (const allocation of allocationsResult.rows) if (allocation.active) allocations.set(allocation.orderLineId, [...(allocations.get(allocation.orderLineId) ?? []), allocation]);
    const lines = new Map<string, unknown[]>();
    for (const line of linesResult.rows) lines.set(line.orderId, [...(lines.get(line.orderId) ?? []), { ...line, allocations: allocations.get(line.id) ?? [] }]);
    const events = new Map<string, unknown[]>();
    for (const event of eventsResult.rows) events.set(event.orderId, [...(events.get(event.orderId) ?? []), event]);
    return jsonOk({ orders: orders.map((order) => ({ ...order, lines: lines.get(order.id) ?? [], history: events.get(order.id) ?? [] })), hasMore: page.hasMore, nextOffset: page.nextOffset });
  } catch (error) {
    console.error('Hospital kitchen queue failed:', error);
    return jsonError('Could not load hospital kitchen orders.', 503);
  }
}
