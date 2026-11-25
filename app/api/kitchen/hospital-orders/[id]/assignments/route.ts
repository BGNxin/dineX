import { currentUser, db, sameOrigin } from '@/lib/server/auth';
import { hasPermission } from '@/lib/server/permissions';
import { asRecord, jsonBodyLimited, requiredText } from '@/lib/server/operations';
import { jsonError, jsonOk } from '@/lib/server/http';

type Context = { params: Promise<{ id: string }> };
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export async function PUT(request: Request, { params }: Context) {
  if (!sameOrigin(request)) return jsonError('Invalid request origin.', 403);
  const actor = await currentUser().catch(() => null);
  if (!actor || !hasPermission(actor, 'kitchen.update')) return jsonError('Kitchen assignment permission required.', 403);
  const { id } = await params;
  const client = await db().connect();
  try {
    const body = asRecord(await jsonBodyLimited(request));
    const reason = requiredText(body.reason, 'Assignment reason', 500, 5);
    if (!Array.isArray(body.lines) || body.lines.length < 1 || body.lines.length > 100) return jsonError('Assign every confirmed hospital meal line.', 400);
    const assignments = body.lines.map((value, index) => {
      if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(`Meal line ${index + 1} is invalid.`);
      const line = value as Record<string, unknown>;
      if (typeof line.lineId !== 'string' || !uuidPattern.test(line.lineId) || !Array.isArray(line.centres) || line.centres.length > 20) throw new Error(`Meal line ${index + 1} needs valid centre assignments.`);
      const centres = line.centres.map((entry, centreIndex) => {
        if (!entry || typeof entry !== 'object' || Array.isArray(entry)) throw new Error(`Centre assignment ${centreIndex + 1} is invalid.`);
        const centre = entry as Record<string, unknown>;
        if (typeof centre.centreId !== 'string' || !uuidPattern.test(centre.centreId)) throw new Error(`Centre assignment ${centreIndex + 1} needs a valid centre.`);
        const quantity = Number(centre.quantity);
        if (!Number.isSafeInteger(quantity) || quantity < 1 || quantity > 100000) throw new Error(`Centre assignment ${centreIndex + 1} must be a positive whole quantity.`);
        return { centreId: centre.centreId, quantity };
      });
      if (new Set(centres.map((centre) => centre.centreId)).size !== centres.length) throw new Error(`Meal line ${index + 1} repeats a centre.`);
      return { lineId: line.lineId, centres };
    });
    if (new Set(assignments.map((line) => line.lineId)).size !== assignments.length) return jsonError('Each meal line may appear once.', 400);
    await client.query('BEGIN');
    const order = await client.query('SELECT id,status FROM dinex_hospital_service_orders WHERE id=$1 FOR UPDATE', [id]);
    if (!order.rows[0]) { await client.query('ROLLBACK'); return jsonError('Hospital meal order not found.', 404); }
    if (order.rows[0].status !== 'confirmed') { await client.query('ROLLBACK'); return jsonError('Kitchen quantities can only be assigned on a confirmed order.', 409); }
    const savedLines = await client.query('SELECT id,confirmed_quantity AS "confirmedQuantity" FROM dinex_hospital_service_order_lines WHERE order_id=$1 ORDER BY id FOR UPDATE', [id]);
    if (!savedLines.rowCount || savedLines.rowCount !== assignments.length || savedLines.rows.some((line) => line.confirmedQuantity === null || !assignments.some((item) => item.lineId === line.id))) {
      await client.query('ROLLBACK'); return jsonError('Assign every current confirmed meal line exactly once.', 409);
    }
    for (const line of savedLines.rows) {
      const submitted = assignments.find((item) => item.lineId === line.id)!;
      const total = submitted.centres.reduce((sum, item) => sum + item.quantity, 0);
      if (total !== line.confirmedQuantity) { await client.query('ROLLBACK'); return jsonError('Centre quantities must add up to the confirmed quantity for every line.', 400); }
    }
    const centreIds = [...new Set(assignments.flatMap((line) => line.centres.map((centre) => centre.centreId)))];
    if (centreIds.length) {
      const activeCentres = await client.query('SELECT id FROM dinex_kitchen_centres WHERE id=ANY($1::uuid[]) AND active FOR SHARE', [centreIds]);
      if (activeCentres.rowCount !== centreIds.length) { await client.query('ROLLBACK'); return jsonError('Every assigned kitchen centre must be active.', 409); }
    }
    const lineIds = savedLines.rows.map((line) => line.id);
    const existing = await client.query(`SELECT id,order_line_id AS "lineId",centre_id AS "centreId",assigned_quantity AS quantity,prepared_quantity AS prepared,dispatched_quantity AS dispatched,accepted_quantity AS accepted
      FROM dinex_hospital_kitchen_allocations WHERE order_line_id=ANY($1::uuid[]) AND active ORDER BY id FOR UPDATE`, [lineIds]);
    const existingMap = new Map(existing.rows.map((item) => [`${item.lineId}:${item.centreId}`, item]));
    const desired = new Map<string, { lineId: string; centreId: string; quantity: number }>(assignments.flatMap((line) => line.centres.map((centre) => [`${line.lineId}:${centre.centreId}`, { lineId: line.lineId, ...centre }] as const)));
    const unchanged = existing.rows.length === desired.size && existing.rows.every((item) => desired.get(`${item.lineId}:${item.centreId}`)?.quantity === item.quantity);
    const hasProgress = existing.rows.some((item) => item.prepared !== null || item.dispatched !== null || item.accepted !== null);
    if (hasProgress && !unchanged) { await client.query('ROLLBACK'); return jsonError('Assignments are locked after preparation starts.', 409); }
    if (unchanged) { await client.query('COMMIT'); return jsonOk({ saved: true, unchanged: true }); }
    for (const item of existing.rows) {
      const key = `${item.lineId}:${item.centreId}`;
      if (!desired.has(key)) {
        await client.query('UPDATE dinex_hospital_kitchen_allocations SET active=false,updated_by=$2,updated_at=now() WHERE id=$1', [item.id, actor.id]);
        await client.query(`INSERT INTO dinex_hospital_kitchen_events(order_id,order_line_id,allocation_id,centre_id,actor_user_id,action,reason,changes)
          VALUES($1,$2,$3,$4,$5,'assigned',$6,$7::jsonb)`, [id,item.lineId,item.id,item.centreId,actor.id,reason,JSON.stringify({ before: { centreId: item.centreId, quantity: item.quantity, active: true }, after: { active: false } })]);
      } else if (desired.get(key)!.quantity !== item.quantity) {
        const updated = desired.get(key)!;
        await client.query('UPDATE dinex_hospital_kitchen_allocations SET assigned_quantity=$2,updated_by=$3,updated_at=now() WHERE id=$1', [item.id,updated.quantity,actor.id]);
        await client.query(`INSERT INTO dinex_hospital_kitchen_events(order_id,order_line_id,allocation_id,centre_id,actor_user_id,action,reason,changes)
          VALUES($1,$2,$3,$4,$5,'assigned',$6,$7::jsonb)`, [id,item.lineId,item.id,item.centreId,actor.id,reason,JSON.stringify({ before: { centreId: item.centreId, quantity: item.quantity }, after: { centreId: item.centreId, quantity: updated.quantity } })]);
      }
    }
    for (const [key, item] of desired) if (!existingMap.has(key)) {
      const created = await client.query('INSERT INTO dinex_hospital_kitchen_allocations(order_line_id,centre_id,assigned_quantity,created_by,updated_by) VALUES($1,$2,$3,$4,$4) RETURNING id', [item.lineId,item.centreId,item.quantity,actor.id]);
      await client.query(`INSERT INTO dinex_hospital_kitchen_events(order_id,order_line_id,allocation_id,centre_id,actor_user_id,action,reason,changes)
        VALUES($1,$2,$3,$4,$5,'assigned',$6,$7::jsonb)`, [id,item.lineId,created.rows[0].id,item.centreId,actor.id,reason,JSON.stringify({ after: { centreId: item.centreId, quantity: item.quantity } })]);
    }
    await client.query('COMMIT');
    return jsonOk({ saved: true, unchanged: false });
  } catch (error) {
    await client.query('ROLLBACK');
    if (error instanceof Error && error.message === 'PAYLOAD_TOO_LARGE') return jsonError('Request body exceeds the 1 MB limit.', 413);
    const message = error instanceof Error ? error.message : '';
    if (/required|between|characters|valid|positive|quantity|centre|meal line|JSON/i.test(message)) return jsonError(message, 400);
    console.error('Hospital kitchen assignment failed:', error);
    return jsonError('Could not assign hospital meal quantities.', 500);
  } finally { client.release(); }
}
