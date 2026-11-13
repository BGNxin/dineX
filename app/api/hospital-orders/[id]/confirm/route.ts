import { db, currentUser, sameOrigin } from '@/lib/server/auth';
import { hasPermission } from '@/lib/server/permissions';
import { asRecord, jsonBodyLimited, requiredText } from '@/lib/server/operations';
import { jsonError, jsonOk } from '@/lib/server/http';

type Context = { params: Promise<{ id: string }> };

export async function POST(request: Request, { params }: Context) {
  if (!sameOrigin(request)) return jsonError('Invalid request origin.', 403);
  const actor = await currentUser().catch(() => null);
  if (!actor || !hasPermission(actor, 'catering.update')) return jsonError('Meal quantity confirmation permission required.', 403);
  const { id } = await params;
  const client = await db().connect();
  try {
    const body = asRecord(await jsonBodyLimited(request));
    const reason = requiredText(body.reason, 'Confirmation reason', 500, 5);
    if (!Array.isArray(body.lines) || body.lines.length < 1 || body.lines.length > 100) return jsonError('Confirm every meal line with a quantity.', 400);
    const confirmations = body.lines.map((value, index) => {
      if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(`Confirmation ${index + 1} is invalid.`);
      const line = value as Record<string, unknown>;
      if (typeof line.lineId !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(line.lineId)) throw new Error(`Confirmation ${index + 1} needs a valid meal line.`);
      const quantity = Number(line.confirmedQuantity);
      if (!Number.isSafeInteger(quantity) || quantity < 0 || quantity > 100000) throw new Error(`Confirmation ${index + 1} quantity must be a whole number from 0 to 100000.`);
      return { lineId: line.lineId, quantity };
    });
    if (new Set(confirmations.map((line) => line.lineId)).size !== confirmations.length) return jsonError('A meal line may be confirmed only once.', 400);
    await client.query('BEGIN');
    const order = await client.query('SELECT id,status FROM dinex_hospital_service_orders WHERE id=$1 FOR UPDATE', [id]);
    if (!order.rows[0]) { await client.query('ROLLBACK'); return jsonError('Hospital meal order not found.', 404); }
    if (order.rows[0].status !== 'draft') { await client.query('ROLLBACK'); return jsonError('Only draft hospital meal orders can be confirmed.', 409); }
    const savedLines = await client.query('SELECT id,requested_quantity,confirmed_quantity FROM dinex_hospital_service_order_lines WHERE order_id=$1 ORDER BY id FOR UPDATE', [id]);
    if (!savedLines.rowCount || savedLines.rowCount !== confirmations.length || savedLines.rows.some((line) => !confirmations.some((confirm) => confirm.lineId === line.id))) {
      await client.query('ROLLBACK'); return jsonError('Confirm every current meal line exactly once.', 409);
    }
    const before = savedLines.rows.map((line) => ({ lineId: line.id, requestedQuantity: line.requested_quantity, confirmedQuantity: line.confirmed_quantity }));
    for (const line of confirmations) await client.query('UPDATE dinex_hospital_service_order_lines SET confirmed_quantity=$2 WHERE id=$1', [line.lineId, line.quantity]);
    await client.query(`UPDATE dinex_hospital_service_orders SET status='confirmed',confirmed_by=$2,confirmed_at=now(),updated_at=now() WHERE id=$1`, [id, actor.id]);
    await client.query(`INSERT INTO dinex_hospital_order_events(order_id,actor_user_id,event_type,reason,changes) VALUES($1,$2,'confirmed',$3,$4::jsonb)`, [id, actor.id, reason, JSON.stringify({ before, after: confirmations })]);
    const { rows } = await client.query(`SELECT o.id,o.hospital_id AS "hospitalId",h.name AS "hospitalName",o.service_date::text AS "serviceDate",o.meal_slot AS "mealSlot",o.status,o.note,o.confirmed_at AS "confirmedAt",
      COALESCE(json_agg(json_build_object('id',l.id,'dishId',l.dish_id,'description',l.description,'requestedQuantity',l.requested_quantity,'confirmedQuantity',l.confirmed_quantity) ORDER BY l.created_at,l.id) FILTER(WHERE l.id IS NOT NULL),'[]'::json) AS lines
      FROM dinex_hospital_service_orders o JOIN dinex_hospitals h ON h.id=o.hospital_id LEFT JOIN dinex_hospital_service_order_lines l ON l.order_id=o.id WHERE o.id=$1 GROUP BY o.id,h.name`, [id]);
    await client.query('COMMIT');
    return jsonOk({ order: rows[0] });
  } catch (error) {
    await client.query('ROLLBACK');
    if (error instanceof Error && error.message === 'PAYLOAD_TOO_LARGE') return jsonError('Request body exceeds the 1 MB limit.', 413);
    const message = error instanceof Error ? error.message : '';
    if (/required|between|characters|valid|quantity|confirmation|JSON/i.test(message)) return jsonError(message, 400);
    console.error('Hospital meal confirmation failed:', error);
    return jsonError('Could not confirm hospital meal quantities.', 500);
  } finally { client.release(); }
}
