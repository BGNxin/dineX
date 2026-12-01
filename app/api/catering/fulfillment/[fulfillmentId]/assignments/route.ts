import { currentUser, db, sameOrigin } from '@/lib/server/auth';
import { hasPermission } from '@/lib/server/permissions';
import { asRecord, jsonBodyLimited, requiredText } from '@/lib/server/operations';
import { jsonError, jsonOk } from '@/lib/server/http';
import { hasCurrentPermission, uuidPattern } from '@/lib/server/catering';

type Context = { params: Promise<{ fulfillmentId: string }> };

export async function POST(request: Request, { params }: Context) {
  if (!sameOrigin(request)) return jsonError('Invalid request origin.', 403);
  const actor = await currentUser().catch(() => null);
  if (!actor || !hasPermission(actor, 'kitchen.update')) return jsonError('Kitchen routing permission required.', 403);
  const { fulfillmentId } = await params;
  if (!uuidPattern.test(fulfillmentId)) return jsonError('Catering kitchen line not found.', 404);
  const client = await db().connect();
  try {
    const body = asRecord(await jsonBodyLimited(request));
    const reason = requiredText(body.reason, 'Centre assignment reason', 500, 5);
    if (!Array.isArray(body.assignments) || body.assignments.length > 10) return jsonError('Choose up to ten centre assignments.', 400);
    const assignments = body.assignments.map((entry, index) => {
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) throw new Error(`Centre assignment ${index + 1} is invalid.`);
      const row = entry as Record<string, unknown>;
      if (typeof row.centreId !== 'string' || !uuidPattern.test(row.centreId)) throw new Error(`Centre assignment ${index + 1} needs a valid centre.`);
      const quantity = Number(row.quantity);
      if (!Number.isSafeInteger(quantity) || quantity < 1 || quantity > 100000) throw new Error(`Centre assignment ${index + 1} quantity must be a whole number from 1 to 100000.`);
      return { centreId: row.centreId, quantity };
    });
    if (new Set(assignments.map((row) => row.centreId)).size !== assignments.length) return jsonError('Each centre can appear once in this assignment.', 400);
    await client.query('BEGIN');
    if (!(await hasCurrentPermission(client, actor, 'kitchen.update'))) { await client.query('ROLLBACK'); return jsonError('Kitchen routing permission is no longer active.', 403); }
    const selected = await client.query('SELECT booking_id,planned_quantity,prepared_quantity,dispatched_quantity,accepted_quantity FROM dinex_catering_fulfillments WHERE id=$1 FOR UPDATE', [fulfillmentId]);
    if (!selected.rows[0]) { await client.query('ROLLBACK'); return jsonError('Catering kitchen line not found.', 404); }
    if ([selected.rows[0].prepared_quantity, selected.rows[0].dispatched_quantity, selected.rows[0].accepted_quantity].some(value => value !== null)) {
      await client.query('ROLLBACK');
      return jsonError('Centre routing is locked after kitchen progress. Record a correction workflow before changing assignments.', 409);
    }
    const booking = await client.query(`SELECT status FROM dinex_catering_bookings WHERE id=$1 FOR UPDATE`, [selected.rows[0].booking_id]);
    if (booking.rows[0]?.status !== 'confirmed') { await client.query('ROLLBACK'); return jsonError('Centre assignments can be changed only for a confirmed booking.', 409); }
    const active = await client.query(`SELECT id,centre_id AS "centreId",planned_quantity AS quantity,prepared_quantity AS prepared,dispatched_quantity AS dispatched,accepted_quantity AS accepted
      FROM dinex_catering_fulfillment_assignments WHERE fulfillment_id=$1 AND active ORDER BY created_at,id FOR UPDATE`, [fulfillmentId]);
    if (active.rows.some(row => row.prepared !== null || row.dispatched !== null || row.accepted !== null)) { await client.query('ROLLBACK'); return jsonError('Centre routing is locked after kitchen progress. Record a correction workflow before changing assignments.', 409); }
    const total = assignments.reduce((sum, row) => sum + row.quantity, 0);
    if (total > Number(selected.rows[0].planned_quantity)) { await client.query('ROLLBACK'); return jsonError('Centre assignments cannot exceed the accepted quote quantity.', 409); }
    const centreIds = assignments.map(row => row.centreId);
    const centres = centreIds.length ? await client.query('SELECT id,name FROM dinex_kitchen_centres WHERE id=ANY($1::uuid[]) AND active ORDER BY name', [centreIds]) : { rows: [], rowCount: 0 };
    if (centres.rowCount !== centreIds.length) { await client.query('ROLLBACK'); return jsonError('Choose active kitchen centres.', 400); }
    const changed = active.rows.length > 0;
    for (const old of active.rows) {
      await client.query('UPDATE dinex_catering_fulfillment_assignments SET active=false,updated_by=$2,updated_at=now() WHERE id=$1', [old.id, actor.id]);
      await client.query(`INSERT INTO dinex_catering_fulfillment_events(booking_id,fulfillment_id,assignment_id,centre_id,actor_user_id,action,reason,before_values,after_values)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8::jsonb,'{}'::jsonb)`, [selected.rows[0].booking_id,fulfillmentId,old.id,old.centreId,actor.id,changed?'routing_revised':'routed',reason,JSON.stringify({centreId:old.centreId,plannedQuantity:old.quantity})]);
    }
    const saved = [];
    for (const row of assignments) {
      const inserted = await client.query(`INSERT INTO dinex_catering_fulfillment_assignments(fulfillment_id,centre_id,planned_quantity,created_by,updated_by)
        VALUES($1,$2,$3,$4,$4) RETURNING id,centre_id AS "centreId",planned_quantity AS "plannedQuantity",active`, [fulfillmentId,row.centreId,row.quantity,actor.id]);
      saved.push(inserted.rows[0]);
      await client.query(`INSERT INTO dinex_catering_fulfillment_events(booking_id,fulfillment_id,assignment_id,centre_id,actor_user_id,action,reason,before_values,after_values)
        VALUES($1,$2,$3,$4,$5,$6,$7,'{}'::jsonb,$8::jsonb)`, [selected.rows[0].booking_id,fulfillmentId,inserted.rows[0].id,row.centreId,actor.id,changed?'routing_revised':'routed',reason,JSON.stringify({centreId:row.centreId,plannedQuantity:row.quantity})]);
    }
    await client.query('COMMIT');
    return jsonOk({ fulfillmentId, assignments: saved, unassignedQuantity: Number(selected.rows[0].planned_quantity) - total });
  } catch (error) {
    await client.query('ROLLBACK');
    if (error instanceof Error && error.message === 'PAYLOAD_TOO_LARGE') return jsonError('Request body exceeds the 1 MB limit.', 413);
    const message = error instanceof Error ? error.message : '';
    if (/required|between|characters|valid|quantity|whole number|JSON/i.test(message)) return jsonError(message, 400);
    console.error('Catering centre assignment failed:', error);
    return jsonError('Could not save catering centre assignments.', 500);
  } finally { client.release(); }
}
