import { db, currentUser, sameOrigin } from '@/lib/server/auth';
import { hasPermission } from '@/lib/server/permissions';
import { asRecord, jsonBodyLimited, optionalText, requiredText } from '@/lib/server/operations';
import { jsonError, jsonOk } from '@/lib/server/http';

type Context = { params: Promise<{ id: string }> };
const selectOrder = `SELECT o.id,o.hospital_id AS "hospitalId",h.name AS "hospitalName",o.service_date::text AS "serviceDate",o.meal_slot AS "mealSlot",o.status,o.note,o.confirmed_at AS "confirmedAt",o.created_at AS "createdAt",o.updated_at AS "updatedAt",
  COALESCE(json_agg(json_build_object('id',l.id,'dishId',l.dish_id,'description',l.description,'requestedQuantity',l.requested_quantity,'confirmedQuantity',l.confirmed_quantity) ORDER BY l.created_at,l.id) FILTER(WHERE l.id IS NOT NULL),'[]'::json) AS lines
  FROM dinex_hospital_service_orders o JOIN dinex_hospitals h ON h.id=o.hospital_id LEFT JOIN dinex_hospital_service_order_lines l ON l.order_id=o.id`;

export async function GET(_request: Request, { params }: Context) {
  const actor = await currentUser().catch(() => null);
  if (!actor || (!hasPermission(actor, 'hospitals.view') && !hasPermission(actor, 'catering.view'))) return jsonError('Hospital meal order access required.', 403);
  const { id } = await params;
  try {
    const { rows } = await db().query(`${selectOrder} WHERE o.id=$1 GROUP BY o.id,h.name`, [id]);
    return rows[0] ? jsonOk({ order: rows[0] }) : jsonError('Hospital meal order not found.', 404);
  } catch (error) {
    console.error('Hospital meal order read failed:', error);
    return jsonError('Could not load hospital meal order.', 503);
  }
}

export async function PATCH(request: Request, { params }: Context) {
  if (!sameOrigin(request)) return jsonError('Invalid request origin.', 403);
  const actor = await currentUser().catch(() => null);
  if (!actor || !hasPermission(actor, 'catering.update')) return jsonError('Hospital meal order update permission required.', 403);
  const { id } = await params;
  const client = await db().connect();
  try {
    const body = asRecord(await jsonBodyLimited(request));
    const reason = requiredText(body.reason, 'Reason', 500, 5);
    const note = body.note === undefined ? undefined : optionalText(body.note, 'Note', 1000);
    let lines: Array<{ dishId: string | null; description: string; quantity: number }> | undefined;
    if (body.lines !== undefined) {
      if (!Array.isArray(body.lines) || body.lines.length < 1 || body.lines.length > 100) return jsonError('Provide between 1 and 100 meal lines.', 400);
      lines = body.lines.map((value, index) => {
        if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(`Meal line ${index + 1} is invalid.`);
        const item = value as Record<string, unknown>;
        const description = requiredText(item.description, `Meal line ${index + 1}`, 120);
        const quantity = Number(item.requestedQuantity);
        if (!Number.isSafeInteger(quantity) || quantity < 1 || quantity > 100000) throw new Error(`Meal line ${index + 1} requested quantity must be a positive whole number.`);
        const dishId = typeof item.dishId === 'string' && item.dishId ? item.dishId : null;
        if (dishId && !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(dishId)) throw new Error(`Meal line ${index + 1} has an invalid dish reference.`);
        return { dishId, description, quantity };
      });
    }
    if (note === undefined && lines === undefined) return jsonError('Provide a note or revised meal lines.', 400);
    await client.query('BEGIN');
    const order = await client.query('SELECT id,status,note FROM dinex_hospital_service_orders WHERE id=$1 FOR UPDATE', [id]);
    if (!order.rows[0]) { await client.query('ROLLBACK'); return jsonError('Hospital meal order not found.', 404); }
    if (order.rows[0].status !== 'draft') { await client.query('ROLLBACK'); return jsonError('Only draft hospital meal orders can be edited.', 409); }
    const before: Record<string, unknown> = { note: order.rows[0].note };
    if (lines) {
      const prior = await client.query('SELECT dish_id AS "dishId",description,requested_quantity AS quantity FROM dinex_hospital_service_order_lines WHERE order_id=$1 ORDER BY created_at,id', [id]);
      before.lines = prior.rows;
      const dishIds = [...new Set(lines.flatMap((line) => line.dishId ? [line.dishId] : []))];
      if (dishIds.length) {
        const dishes = await client.query('SELECT id,name FROM dinex_dishes WHERE id=ANY($1::uuid[]) AND active=true', [dishIds]);
        if (dishes.rowCount !== dishIds.length) { await client.query('ROLLBACK'); return jsonError('Every selected dish must exist and be active.', 409); }
        const names = new Map(dishes.rows.map((dish) => [dish.id, dish.name]));
        for (const line of lines) if (line.dishId) line.description = names.get(line.dishId)!;
      }
      await client.query('DELETE FROM dinex_hospital_service_order_lines WHERE order_id=$1', [id]);
      for (const line of lines) await client.query('INSERT INTO dinex_hospital_service_order_lines(order_id,dish_id,description,requested_quantity) VALUES($1,$2,$3,$4)', [id, line.dishId, line.description, line.quantity]);
    }
    if (note !== undefined) await client.query('UPDATE dinex_hospital_service_orders SET note=$2,updated_at=now() WHERE id=$1', [id, note]);
    else await client.query('UPDATE dinex_hospital_service_orders SET updated_at=now() WHERE id=$1', [id]);
    const after = { note: note ?? order.rows[0].note, ...(lines ? { lines } : {}) };
    await client.query(`INSERT INTO dinex_hospital_order_events(order_id,actor_user_id,event_type,reason,changes) VALUES($1,$2,'corrected',$3,$4::jsonb)`, [id, actor.id, reason, JSON.stringify({ before, after })]);
    const { rows } = await client.query(`${selectOrder} WHERE o.id=$1 GROUP BY o.id,h.name`, [id]);
    await client.query('COMMIT');
    return jsonOk({ order: rows[0] });
  } catch (error) {
    await client.query('ROLLBACK');
    if (error instanceof Error && error.message === 'PAYLOAD_TOO_LARGE') return jsonError('Request body exceeds the 1 MB limit.', 413);
    const message = error instanceof Error ? error.message : '';
    if (/required|between|characters|valid|quantity|meal line|JSON/i.test(message)) return jsonError(message, 400);
    console.error('Hospital meal order update failed:', error);
    return jsonError('Could not update hospital meal order.', 500);
  } finally { client.release(); }
}
