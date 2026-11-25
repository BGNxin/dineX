import { currentUser, db, sameOrigin } from '@/lib/server/auth';
import { hasPermission } from '@/lib/server/permissions';
import { asRecord, jsonBodyLimited, requiredText } from '@/lib/server/operations';
import { jsonError, jsonOk } from '@/lib/server/http';

type Context = { params: Promise<{ id: string }> };

export async function PATCH(request: Request, { params }: Context) {
  if (!sameOrigin(request)) return jsonError('Invalid request origin.', 403);
  const actor = await currentUser().catch(() => null);
  if (!actor || !hasPermission(actor, 'kitchen.update')) return jsonError('Kitchen configuration permission required.', 403);
  const { id } = await params;
  const client = await db().connect();
  try {
    const body = asRecord(await jsonBodyLimited(request));
    await client.query('BEGIN');
    const { rows } = await client.query('SELECT id,name,active FROM dinex_kitchen_centres WHERE id=$1 FOR UPDATE', [id]);
    if (!rows[0]) { await client.query('ROLLBACK'); return jsonError('Kitchen centre not found.', 404); }
    const prior = rows[0];
    const name = body.name === undefined ? prior.name : requiredText(body.name, 'Kitchen centre name', 100, 2);
    const active = body.active === undefined ? prior.active : body.active;
    if (typeof active !== 'boolean') { await client.query('ROLLBACK'); return jsonError('Active status must be true or false.', 400); }
    if (active !== prior.active && !active) {
      const use = await client.query(`SELECT count(*)::int AS count FROM dinex_hospital_kitchen_allocations a
        JOIN dinex_hospital_service_order_lines l ON l.id=a.order_line_id JOIN dinex_hospital_service_orders o ON o.id=l.order_id
        WHERE a.centre_id=$1 AND a.active AND o.status='confirmed'`, [id]);
      if (use.rows[0].count > 0) { await client.query('ROLLBACK'); return jsonError('Reassign active hospital meal quantities before deactivating this centre.', 409); }
    }
    const { rows: updated } = await client.query(`UPDATE dinex_kitchen_centres SET name=$2,active=$3,updated_at=now() WHERE id=$1
      RETURNING id,name,active,created_at AS "createdAt",updated_at AS "updatedAt"`, [id, name, active]);
    const action = !prior.active && active ? 'reactivated' : prior.active && !active ? 'deactivated' : 'updated';
    await client.query('INSERT INTO dinex_kitchen_centre_events(centre_id,actor_user_id,action,changes) VALUES($1,$2,$3,$4::jsonb)', [id, actor.id, action, JSON.stringify({ before: prior, after: { name, active } })]);
    await client.query('COMMIT');
    return jsonOk({ centre: updated[0] });
  } catch (error) {
    await client.query('ROLLBACK');
    if ((error as { code?: string }).code === '23505') return jsonError('A kitchen centre with this name already exists.', 409);
    if (error instanceof Error && error.message === 'PAYLOAD_TOO_LARGE') return jsonError('Request body exceeds the 1 MB limit.', 413);
    const message = error instanceof Error ? error.message : '';
    if (/required|between|characters|JSON/i.test(message)) return jsonError(message, 400);
    console.error('Kitchen centre update failed:', error);
    return jsonError('Could not update kitchen centre.', 500);
  } finally { client.release(); }
}
