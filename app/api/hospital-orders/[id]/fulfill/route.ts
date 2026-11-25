import { db, currentUser, sameOrigin } from '@/lib/server/auth';
import { hasPermission } from '@/lib/server/permissions';
import { asRecord, jsonBodyLimited, requiredText } from '@/lib/server/operations';
import { hospitalOrderSelect } from '@/lib/server/hospital-orders';
import { jsonError, jsonOk } from '@/lib/server/http';

type Context = { params: Promise<{ id: string }> };

export async function POST(request: Request, { params }: Context) {
  if (!sameOrigin(request)) return jsonError('Invalid request origin.', 403);
  const actor = await currentUser().catch(() => null);
  if (!actor || !hasPermission(actor, 'catering.update')) return jsonError('Hospital order fulfilment permission required.', 403);
  const { id } = await params;
  const client = await db().connect();
  try {
    const body = asRecord(await jsonBodyLimited(request));
    const reason = requiredText(body.reason, 'Fulfilment note', 500, 5);
    if (!Array.isArray(body.lines) || body.lines.length < 1 || body.lines.length > 100) return jsonError('Record a fulfilled quantity for every meal line.', 400);
    const fulfilled = body.lines.map((value, index) => {
      if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(`Fulfilment ${index + 1} is invalid.`);
      const line = value as Record<string, unknown>;
      if (typeof line.lineId !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(line.lineId)) throw new Error(`Fulfilment ${index + 1} needs a valid meal line.`);
      const quantity = Number(line.fulfilledQuantity);
      if (!Number.isSafeInteger(quantity) || quantity < 0 || quantity > 100000) throw new Error(`Fulfilment ${index + 1} quantity must be a whole number from 0 to 100000.`);
      return { lineId: line.lineId, fulfilledQuantity: quantity };
    });
    if (new Set(fulfilled.map((line) => line.lineId)).size !== fulfilled.length) return jsonError('A meal line may be recorded only once.', 400);
    await client.query('BEGIN');
    const order = await client.query('SELECT id,status FROM dinex_hospital_service_orders WHERE id=$1 FOR UPDATE', [id]);
    if (!order.rows[0]) { await client.query('ROLLBACK'); return jsonError('Hospital meal order not found.', 404); }
    if (order.rows[0].status !== 'confirmed') { await client.query('ROLLBACK'); return jsonError('Only confirmed orders can be marked fulfilled.', 409); }
    const kitchenAssignments = await client.query(`SELECT 1 FROM dinex_hospital_kitchen_allocations a
      JOIN dinex_hospital_service_order_lines l ON l.id=a.order_line_id WHERE l.order_id=$1 AND a.active LIMIT 1`, [id]);
    if (kitchenAssignments.rowCount) { await client.query('ROLLBACK'); return jsonError('Complete kitchen acceptance for assigned lines; fulfilled quantities are derived from accepted quantities.', 409); }
    const saved = await client.query('SELECT id,confirmed_quantity AS "confirmedQuantity" FROM dinex_hospital_service_order_lines WHERE order_id=$1 ORDER BY id FOR UPDATE', [id]);
    if (!saved.rowCount || saved.rowCount !== fulfilled.length || saved.rows.some((line) => !fulfilled.some((entry) => entry.lineId === line.id)) || saved.rows.some((line) => line.confirmedQuantity === null)) {
      await client.query('ROLLBACK');
      return jsonError('Record a fulfilled quantity for every currently confirmed meal line.', 409);
    }
    for (const line of fulfilled) await client.query('UPDATE dinex_hospital_service_order_lines SET fulfilled_quantity=$2 WHERE id=$1', [line.lineId, line.fulfilledQuantity]);
    await client.query(`UPDATE dinex_hospital_service_orders SET status='fulfilled',fulfilled_by=$2,fulfilled_at=now(),updated_at=now() WHERE id=$1`, [id, actor.id]);
    await client.query(`INSERT INTO dinex_hospital_order_events(order_id,actor_user_id,event_type,reason,changes) VALUES($1,$2,'fulfilled',$3,$4::jsonb)`, [id, actor.id, reason, JSON.stringify({ before: saved.rows, after: fulfilled })]);
    const { rows } = await client.query(`${hospitalOrderSelect} WHERE o.id=$1 GROUP BY o.id,h.name`, [id]);
    await client.query('COMMIT');
    return jsonOk({ order: rows[0] });
  } catch (error) {
    await client.query('ROLLBACK');
    if (error instanceof Error && error.message === 'PAYLOAD_TOO_LARGE') return jsonError('Request body exceeds the 1 MB limit.', 413);
    const message = error instanceof Error ? error.message : '';
    if (/required|between|characters|valid|quantity|fulfilment|JSON/i.test(message)) return jsonError(message, 400);
    console.error('Hospital order fulfilment failed:', error);
    return jsonError('Could not record hospital order fulfilment.', 500);
  } finally { client.release(); }
}
