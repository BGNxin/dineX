import { db, currentUser, sameOrigin } from '@/lib/server/auth';
import { hasPermission } from '@/lib/server/permissions';
import { asRecord, jsonBodyLimited, optionalText, requiredText } from '@/lib/server/operations';
import { jsonError, jsonOk } from '@/lib/server/http';

type Context = { params: Promise<{ id: string }> };

export async function GET(_request: Request, { params }: Context) {
  const actor = await currentUser().catch(() => null);
  if (!actor || !hasPermission(actor, 'hospitals.view')) return jsonError('Hospital access required.', 403);
  const { id } = await params;
  try {
    const { rows } = await db().query('SELECT id,name,contact,location,active,created_at,updated_at FROM dinex_hospitals WHERE id=$1', [id]);
    return rows[0] ? jsonOk({ hospital: rows[0] }) : jsonError('Hospital not found.', 404);
  } catch (error) {
    console.error('Hospital read failed:', error);
    return jsonError('Could not load hospital.', 503);
  }
}

export async function PATCH(request: Request, { params }: Context) {
  if (!sameOrigin(request)) return jsonError('Invalid request origin.', 403);
  const actor = await currentUser().catch(() => null);
  if (!actor || !hasPermission(actor, 'hospitals.update')) return jsonError('Hospital update permission required.', 403);
  const { id } = await params;
  try {
    const body = asRecord(await jsonBodyLimited(request));
    const sets: string[] = [];
    const values: unknown[] = [];
    if (body.name !== undefined) sets.push(`name=$${values.push(requiredText(body.name, 'Hospital name', 160, 2))}`);
    if (body.contact !== undefined) sets.push(`contact=$${values.push(optionalText(body.contact, 'Contact', 120))}`);
    if (body.location !== undefined) sets.push(`location=$${values.push(optionalText(body.location, 'Location', 160))}`);
    if (body.active !== undefined) {
      if (typeof body.active !== 'boolean') return jsonError('Active must be true or false.', 400);
      sets.push(`active=$${values.push(body.active)}`);
    }
    if (!sets.length) return jsonError('Provide at least one hospital field to update.', 400);
    values.push(id);
    const { rows } = await db().query(`UPDATE dinex_hospitals SET ${sets.join(',')},updated_at=now() WHERE id=$${values.length} RETURNING id,name,contact,location,active,created_at,updated_at`, values);
    if (!rows[0]) return jsonError('Hospital not found.', 404);
    return jsonOk({ hospital: rows[0] });
  } catch (error) {
    if (error instanceof Error && error.message === 'PAYLOAD_TOO_LARGE') return jsonError('Request body exceeds the 1 MB limit.', 413);
    if ((error as { code?: string })?.code === '23505') return jsonError('An active hospital already uses this name.', 409);
    const message = error instanceof Error ? error.message : '';
    if (/required|between|characters|JSON/i.test(message)) return jsonError(message, 400);
    console.error('Hospital update failed:', error);
    return jsonError('Could not update hospital.', 500);
  }
}

export async function DELETE(request: Request, { params }: Context) {
  if (!sameOrigin(request)) return jsonError('Invalid request origin.', 403);
  const actor = await currentUser().catch(() => null);
  if (!actor || !hasPermission(actor, 'hospitals.delete')) return jsonError('Hospital removal permission required.', 403);
  const { id } = await params;
  try {
    const { rows } = await db().query(`UPDATE dinex_hospitals SET active=false,updated_at=now() WHERE id=$1 AND active=true RETURNING id`, [id]);
    if (!rows[0]) return jsonError('Active hospital not found.', 404);
    return jsonOk({ deactivated: true, retainedForAudit: true });
  } catch (error) {
    console.error('Hospital removal failed:', error);
    return jsonError('Could not deactivate hospital.', 500);
  }
}
