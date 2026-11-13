import { db, currentUser, sameOrigin } from '@/lib/server/auth';
import { hasPermission } from '@/lib/server/permissions';
import { asRecord, jsonBodyLimited, optionalText, requiredText, validMoney } from '@/lib/server/operations';
import { jsonError, jsonOk } from '@/lib/server/http';

type Context = { params: Promise<{ id: string }> };

export async function PATCH(request: Request, { params }: Context) {
  if (!sameOrigin(request)) return jsonError('Invalid request origin.', 403);
  const actor = await currentUser().catch(() => null);
  if (!actor || !hasPermission(actor, 'menu.edit')) return jsonError('Menu edit permission required.', 403);
  const { id } = await params;
  try {
    const body = asRecord(await jsonBodyLimited(request));
    const sets: string[] = [];
    const values: unknown[] = [];
    if (body.name !== undefined) sets.push(`name=$${values.push(requiredText(body.name, 'Dish name', 120))}`);
    if (body.localName !== undefined) sets.push(`local_name=$${values.push(optionalText(body.localName, 'Local dish name', 120))}`);
    if (body.category !== undefined) sets.push(`category=$${values.push(optionalText(body.category, 'Category', 80))}`);
    if (body.unitRate !== undefined) sets.push(`unit_rate=$${values.push(body.unitRate === null || body.unitRate === '' ? null : validMoney(body.unitRate, 'Unit rate', true))}`);
    if (body.active !== undefined) {
      if (typeof body.active !== 'boolean') return jsonError('Active must be true or false.', 400);
      sets.push(`active=$${values.push(body.active)}`);
    }
    if (!sets.length) return jsonError('Provide at least one dish field to update.', 400);
    values.push(id);
    const { rows } = await db().query(`UPDATE dinex_dishes SET ${sets.join(',')},updated_at=now() WHERE id=$${values.length} RETURNING id,name,local_name AS "localName",category,unit_rate::float8 AS "unitRate",active,created_at,updated_at`, values);
    if (!rows[0]) return jsonError('Dish not found.', 404);
    return jsonOk({ dish: rows[0] });
  } catch (error) {
    if (error instanceof Error && error.message === 'PAYLOAD_TOO_LARGE') return jsonError('Request body exceeds the 1 MB limit.', 413);
    if ((error as { code?: string })?.code === '23505') return jsonError('A dish with this name already exists.', 409);
    const message = error instanceof Error ? error.message : '';
    if (/required|between|characters|greater than|zero or greater|JSON/i.test(message)) return jsonError(message, 400);
    console.error('Dish update failed:', error);
    return jsonError('Could not update dish.', 500);
  }
}

export async function DELETE(request: Request, { params }: Context) {
  if (!sameOrigin(request)) return jsonError('Invalid request origin.', 403);
  const actor = await currentUser().catch(() => null);
  if (!actor || !hasPermission(actor, 'menu.edit')) return jsonError('Menu edit permission required.', 403);
  const { id } = await params;
  try {
    const { rows } = await db().query('UPDATE dinex_dishes SET active=false,updated_at=now() WHERE id=$1 AND active=true RETURNING id', [id]);
    if (!rows[0]) return jsonError('Active dish not found.', 404);
    return jsonOk({ deactivated: true, retainedForAudit: true });
  } catch (error) {
    console.error('Dish removal failed:', error);
    return jsonError('Could not deactivate dish.', 500);
  }
}
