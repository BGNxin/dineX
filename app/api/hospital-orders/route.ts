import { db, currentUser, sameOrigin } from '@/lib/server/auth';
import { hasPermission } from '@/lib/server/permissions';
import { asRecord, jsonBodyLimited, mealSlots, offsetFrom, optionalText, pageResult, requiredText, validDate } from '@/lib/server/operations';
import { jsonError, jsonOk } from '@/lib/server/http';

function normalizeLines(value: unknown) {
  if (!Array.isArray(value) || value.length < 1 || value.length > 100) throw new Error('Add between 1 and 100 meal lines.');
  return value.map((entry, index) => {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) throw new Error(`Meal line ${index + 1} is invalid.`);
    const line = entry as Record<string, unknown>;
    const description = requiredText(line.description, `Meal line ${index + 1}`, 120);
    const quantity = Number(line.requestedQuantity);
    if (!Number.isSafeInteger(quantity) || quantity < 1 || quantity > 100000) throw new Error(`Meal line ${index + 1} requested quantity must be a positive whole number.`);
    const dishId = typeof line.dishId === 'string' && line.dishId ? line.dishId : null;
    if (dishId && !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(dishId)) throw new Error(`Meal line ${index + 1} has an invalid dish reference.`);
    return { dishId, description, quantity };
  });
}

const orderSelect = `SELECT o.id,o.hospital_id AS "hospitalId",h.name AS "hospitalName",o.service_date::text AS "serviceDate",o.meal_slot AS "mealSlot",o.status,o.note,
  o.confirmed_at AS "confirmedAt",o.created_at AS "createdAt",o.updated_at AS "updatedAt",
  COALESCE(json_agg(json_build_object('id',l.id,'dishId',l.dish_id,'description',l.description,'requestedQuantity',l.requested_quantity,'confirmedQuantity',l.confirmed_quantity) ORDER BY l.created_at,l.id) FILTER(WHERE l.id IS NOT NULL),'[]'::json) AS lines
  FROM dinex_hospital_service_orders o JOIN dinex_hospitals h ON h.id=o.hospital_id LEFT JOIN dinex_hospital_service_order_lines l ON l.order_id=o.id`;

export async function GET(request: Request) {
  const actor = await currentUser().catch(() => null);
  if (!actor || (!hasPermission(actor, 'hospitals.view') && !hasPermission(actor, 'catering.view'))) return jsonError('Hospital meal order access required.', 403);
  const url = new URL(request.url);
  const offset = offsetFrom(url.searchParams.get('offset'));
  const values: unknown[] = [];
  const clauses: string[] = [];
  const hospitalId = url.searchParams.get('hospitalId');
  const serviceDate = url.searchParams.get('serviceDate');
  const status = url.searchParams.get('status');
  if (hospitalId) { values.push(hospitalId); clauses.push(`o.hospital_id=$${values.length}::uuid`); }
  if (serviceDate) {
    try { values.push(validDate(serviceDate, 'Service date')); } catch (error) { return jsonError(error instanceof Error ? error.message : 'Invalid date.', 400); }
    clauses.push(`o.service_date=$${values.length}`);
  }
  if (status) {
    if (!['draft','confirmed','cancelled'].includes(status)) return jsonError('Choose a valid hospital meal order status.', 400);
    values.push(status); clauses.push(`o.status=$${values.length}`);
  }
  values.push(51, offset);
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  try {
    const { rows } = await db().query(`${orderSelect} ${where} GROUP BY o.id,h.name ORDER BY o.service_date DESC,o.meal_slot,o.created_at DESC LIMIT $${values.length - 1} OFFSET $${values.length}`, values);
    const result = pageResult(rows, offset);
    return jsonOk({ orders: result.rows, hasMore: result.hasMore, nextOffset: result.nextOffset });
  } catch (error) {
    console.error('Hospital meal order list failed:', error);
    return jsonError('Could not load hospital meal orders.', 503);
  }
}

export async function POST(request: Request) {
  if (!sameOrigin(request)) return jsonError('Invalid request origin.', 403);
  const actor = await currentUser().catch(() => null);
  if (!actor || !hasPermission(actor, 'catering.create')) return jsonError('Hospital meal order creation permission required.', 403);
  const client = await db().connect();
  try {
    const body = asRecord(await jsonBodyLimited(request));
    if (typeof body.hospitalId !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(body.hospitalId)) return jsonError('Choose a valid hospital.', 400);
    const serviceDate = validDate(body.serviceDate, 'Service date');
    if (typeof body.mealSlot !== 'string' || !mealSlots.includes(body.mealSlot as typeof mealSlots[number])) return jsonError('Choose a supported meal slot.', 400);
    const note = optionalText(body.note, 'Note', 1000);
    const lines = normalizeLines(body.lines);
    await client.query('BEGIN');
    const hospital = await client.query('SELECT id FROM dinex_hospitals WHERE id=$1 AND active=true FOR SHARE', [body.hospitalId]);
    if (!hospital.rows[0]) { await client.query('ROLLBACK'); return jsonError('Active hospital not found.', 404); }
    const dishIds = [...new Set(lines.flatMap((line) => line.dishId ? [line.dishId] : []))];
    if (dishIds.length) {
      const dishes = await client.query('SELECT id,name FROM dinex_dishes WHERE id=ANY($1::uuid[]) AND active=true', [dishIds]);
      if (dishes.rowCount !== dishIds.length) { await client.query('ROLLBACK'); return jsonError('Every selected dish must exist and be active.', 409); }
      const names = new Map(dishes.rows.map((dish) => [dish.id, dish.name]));
      for (const line of lines) if (line.dishId) line.description = names.get(line.dishId)!;
    }
    const inserted = await client.query(`INSERT INTO dinex_hospital_service_orders(hospital_id,service_date,meal_slot,note,created_by)
      VALUES($1,$2,$3,$4,$5) RETURNING id`, [body.hospitalId, serviceDate, body.mealSlot, note, actor.id]);
    const id = inserted.rows[0].id;
    for (const line of lines) await client.query(`INSERT INTO dinex_hospital_service_order_lines(order_id,dish_id,description,requested_quantity) VALUES($1,$2,$3,$4)`, [id, line.dishId, line.description, line.quantity]);
    await client.query(`INSERT INTO dinex_hospital_order_events(order_id,actor_user_id,event_type,reason,changes) VALUES($1,$2,'created','Hospital meal order recorded.',$3::jsonb)`, [id, actor.id, JSON.stringify({ lineCount: lines.length })]);
    const { rows } = await client.query(`${orderSelect} WHERE o.id=$1 GROUP BY o.id,h.name`, [id]);
    await client.query('COMMIT');
    return jsonOk({ order: rows[0] }, 201);
  } catch (error) {
    await client.query('ROLLBACK');
    if (error instanceof Error && error.message === 'PAYLOAD_TOO_LARGE') return jsonError('Request body exceeds the 1 MB limit.', 413);
    if ((error as { code?: string })?.code === '23505') return jsonError('An order already exists for this hospital, date and meal slot.', 409);
    if ((error as { code?: string })?.code === '23503') return jsonError('Hospital or dish record was not found.', 404);
    const message = error instanceof Error ? error.message : '';
    if (/required|between|characters|valid|YYYY|calendar|quantity|lines|meal line|JSON/i.test(message)) return jsonError(message, 400);
    console.error('Hospital meal order create failed:', error);
    return jsonError('Could not create hospital meal order.', 500);
  } finally { client.release(); }
}
