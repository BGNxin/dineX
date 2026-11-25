import { currentUser, db, sameOrigin } from '@/lib/server/auth';
import { hasPermission } from '@/lib/server/permissions';
import { asRecord, jsonBodyLimited, requiredText } from '@/lib/server/operations';
import { jsonError, jsonOk } from '@/lib/server/http';

export async function GET() {
  const actor = await currentUser().catch(() => null);
  if (!actor || !hasPermission(actor, 'kitchen.view')) return jsonError('Kitchen access required.', 403);
  try {
    const { rows } = await db().query(`SELECT c.id,c.name,c.active,c.created_at AS "createdAt",c.updated_at AS "updatedAt",
      (SELECT count(*)::int FROM dinex_hospital_kitchen_allocations a JOIN dinex_hospital_service_order_lines l ON l.id=a.order_line_id
        JOIN dinex_hospital_service_orders o ON o.id=l.order_id WHERE a.centre_id=c.id AND a.active AND o.status='confirmed') AS "activeAssignments"
      FROM dinex_kitchen_centres c ORDER BY c.active DESC,c.name`);
    return jsonOk({ centres: rows });
  } catch (error) {
    console.error('Kitchen centre list failed:', error);
    return jsonError('Could not load kitchen centres.', 503);
  }
}

export async function POST(request: Request) {
  if (!sameOrigin(request)) return jsonError('Invalid request origin.', 403);
  const actor = await currentUser().catch(() => null);
  if (!actor || !hasPermission(actor, 'kitchen.update')) return jsonError('Kitchen configuration permission required.', 403);
  const client = await db().connect();
  try {
    const body = asRecord(await jsonBodyLimited(request));
    const name = requiredText(body.name, 'Kitchen centre name', 100, 2);
    await client.query('BEGIN');
    const { rows } = await client.query(`INSERT INTO dinex_kitchen_centres(name,created_by) VALUES($1,$2)
      RETURNING id,name,active,created_at AS "createdAt",updated_at AS "updatedAt"`, [name, actor.id]);
    await client.query(`INSERT INTO dinex_kitchen_centre_events(centre_id,actor_user_id,action,changes) VALUES($1,$2,'created',$3::jsonb)`, [rows[0].id, actor.id, JSON.stringify({ name, active: true })]);
    await client.query('COMMIT');
    return jsonOk({ centre: rows[0] }, 201);
  } catch (error) {
    await client.query('ROLLBACK');
    if ((error as { code?: string }).code === '23505') return jsonError('A kitchen centre with this name already exists.', 409);
    if (error instanceof Error && error.message === 'PAYLOAD_TOO_LARGE') return jsonError('Request body exceeds the 1 MB limit.', 413);
    const message = error instanceof Error ? error.message : '';
    if (/required|between|characters|JSON/i.test(message)) return jsonError(message, 400);
    console.error('Kitchen centre create failed:', error);
    return jsonError('Could not create kitchen centre.', 500);
  } finally { client.release(); }
}
