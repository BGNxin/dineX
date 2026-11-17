import { db, currentUser, sameOrigin } from '@/lib/server/auth';
import { hasPermission } from '@/lib/server/permissions';
import { asRecord, jsonBodyLimited, requiredText } from '@/lib/server/operations';
import { hospitalOrderSelect } from '@/lib/server/hospital-orders';
import { jsonError, jsonOk } from '@/lib/server/http';

type Context = { params: Promise<{ id: string }> };

export async function PATCH(request: Request, { params }: Context) {
  if (!sameOrigin(request)) return jsonError('Invalid request origin.', 403);
  const actor = await currentUser().catch(() => null);
  if (!actor || !hasPermission(actor, 'catering.update')) return jsonError('Hospital meal quantity correction permission required.', 403);
  const { id } = await params;
  const client = await db().connect();
  try {
    const body = asRecord(await jsonBodyLimited(request));
    const reason = requiredText(body.reason, 'Correction reason', 500, 5);
    if (!Array.isArray(body.lines) || body.lines.length < 1 || body.lines.length > 100) return jsonError('Correct every meal line with requested and confirmed quantities.', 400);
    const corrections = body.lines.map((value, index) => {
      if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(`Correction ${index + 1} is invalid.`);
      const line = value as Record<string, unknown>;
      if (typeof line.lineId !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(line.lineId)) throw new Error(`Correction ${index + 1} needs a valid meal line.`);
      const requestedQuantity = Number(line.requestedQuantity);
      const confirmedQuantity = Number(line.confirmedQuantity);
      if (!Number.isSafeInteger(requestedQuantity) || requestedQuantity < 1 || requestedQuantity > 100000) throw new Error(`Correction ${index + 1} requested quantity must be a positive whole number.`);
      if (!Number.isSafeInteger(confirmedQuantity) || confirmedQuantity < 0 || confirmedQuantity > 100000) throw new Error(`Correction ${index + 1} confirmed quantity must be a whole number from 0 to 100000.`);
      return { lineId: line.lineId, requestedQuantity, confirmedQuantity };
    });
    if (new Set(corrections.map((line) => line.lineId)).size !== corrections.length) return jsonError('A meal line may be corrected only once.', 400);
    await client.query('BEGIN');
    const order = await client.query('SELECT id,status FROM dinex_hospital_service_orders WHERE id=$1 FOR UPDATE', [id]);
    if (!order.rows[0]) { await client.query('ROLLBACK'); return jsonError('Hospital meal order not found.', 404); }
    if (order.rows[0].status !== 'confirmed') { await client.query('ROLLBACK'); return jsonError('Only confirmed orders can have confirmed quantities corrected; draft orders use the order edit form.', 409); }
    const saved = await client.query(`SELECT l.id,l.requested_quantity AS "requestedQuantity",l.confirmed_quantity AS "confirmedQuantity"
      FROM dinex_hospital_service_order_lines l WHERE l.order_id=$1 ORDER BY l.id FOR UPDATE`, [id]);
    if (!saved.rowCount || saved.rowCount !== corrections.length || saved.rows.some((line) => !corrections.some((correction) => correction.lineId === line.id))) {
      await client.query('ROLLBACK');
      return jsonError('Correct every current meal line exactly once.', 409);
    }
    const invoiced = await client.query('SELECT 1 FROM dinex_hospital_invoice_lines WHERE hospital_order_id=$1 LIMIT 1', [id]);
    if (invoiced.rowCount) { await client.query('ROLLBACK'); return jsonError('A billed order cannot be quantity-corrected; issue a financial correction through the billing workflow.', 409); }
    const before = saved.rows;
    const changed = corrections.some((line) => {
      const previous = saved.rows.find((row) => row.id === line.lineId)!;
      return previous.requestedQuantity !== line.requestedQuantity || previous.confirmedQuantity !== line.confirmedQuantity;
    });
    if (!changed) { await client.query('ROLLBACK'); return jsonError('Enter at least one changed quantity.', 400); }
    for (const line of corrections) await client.query('UPDATE dinex_hospital_service_order_lines SET requested_quantity=$2,confirmed_quantity=$3 WHERE id=$1', [line.lineId, line.requestedQuantity, line.confirmedQuantity]);
    await client.query(`UPDATE dinex_hospital_service_orders SET updated_at=now() WHERE id=$1`, [id]);
    await client.query(`INSERT INTO dinex_hospital_order_events(order_id,actor_user_id,event_type,reason,changes) VALUES($1,$2,'corrected',$3,$4::jsonb)`, [id, actor.id, reason, JSON.stringify({ before, after: corrections })]);
    const { rows } = await client.query(`${hospitalOrderSelect} WHERE o.id=$1 GROUP BY o.id,h.name`, [id]);
    await client.query('COMMIT');
    return jsonOk({ order: rows[0] });
  } catch (error) {
    await client.query('ROLLBACK');
    if (error instanceof Error && error.message === 'PAYLOAD_TOO_LARGE') return jsonError('Request body exceeds the 1 MB limit.', 413);
    const message = error instanceof Error ? error.message : '';
    if (/required|between|characters|valid|quantity|correction|JSON/i.test(message)) return jsonError(message, 400);
    console.error('Hospital meal quantity correction failed:', error);
    return jsonError('Could not correct hospital meal quantities.', 500);
  } finally { client.release(); }
}
