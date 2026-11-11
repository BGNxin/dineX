import type { Role } from '@/lib/data';
import { db, canManageRole, currentUser, roleRank, sameOrigin } from '@/lib/server/auth';
import { hasPermission, isPermission } from '@/lib/server/permissions';
import { ownerControlledPermissions } from '@/lib/permissions';
import { jsonError, jsonOk } from '@/lib/server/http';

type Context = { params: Promise<{ id: string }> };
const roles: Role[] = ['superadmin', 'admin', 'manager', 'staff'];

export async function PATCH(request: Request, { params }: Context) {
  if (!sameOrigin(request)) return jsonError('Invalid request origin.', 403);
  const actor = await currentUser().catch(() => null);
  if (!actor || !hasPermission(actor, 'users.update')) return jsonError('Staff account update permission required.', 403);
  const { id } = await params;
  if (id === actor.id) return jsonError('You cannot modify your own account here.', 400);
  const body = await request.json().catch(() => null);
  if (!body || typeof body !== 'object' || Array.isArray(body)) return jsonError('User changes are required.', 400);

  const client = await db().connect();
  try {
    await client.query('BEGIN');
    if (body.role !== undefined || body.active !== undefined) await client.query("SELECT pg_advisory_xact_lock(hashtextextended('dinex-active-superadmin',0))");
    const { rows } = await client.query('SELECT id,role,deleted_at FROM dinex_users WHERE id=$1 FOR UPDATE', [id]);
    const target = rows[0];
    if (!target) { await client.query('ROLLBACK'); return jsonError('User not found.', 404); }
    if (target.deleted_at && body.active !== true) { await client.query('ROLLBACK'); return jsonError('Restore this staff account before editing it.', 409); }
    if (!canManageRole(actor.role, target.role)) { await client.query('ROLLBACK'); return jsonError('You cannot manage an account at this role level.', 403); }
    const nextRole = (body.role ?? target.role) as Role;
    const nextActive = body.active ?? true;
    if (target.role === 'superadmin' && target.active && !target.deleted_at && (nextRole !== 'superadmin' || nextActive === false)) {
      const activeOwners = await client.query("SELECT count(*)::int AS count FROM dinex_users WHERE role='superadmin' AND active=true AND deleted_at IS NULL");
      if (activeOwners.rows[0].count <= 1) { await client.query('ROLLBACK'); return jsonError('The last active Super Admin cannot be disabled or demoted.', 409); }
    }

    const fields: string[] = [];
    const values: unknown[] = [];
    if (body.name !== undefined) {
      const name = typeof body.name === 'string' ? body.name.trim() : '';
      if (name.length < 2 || name.length > 100) { await client.query('ROLLBACK'); return jsonError('Name must contain 2 to 100 characters.', 400); }
      fields.push(`display_name=$${values.push(name)}`);
    }
    if (body.username !== undefined) {
      const username = typeof body.username === 'string' ? body.username.trim().toLowerCase() : '';
      if (!/^[a-z0-9][a-z0-9._-]{2,31}$/.test(username)) { await client.query('ROLLBACK'); return jsonError('Enter a valid username.', 400); }
      fields.push(`username=$${values.push(username)}`);
    }
    if (body.role !== undefined) {
      if (!roles.includes(body.role as Role)) { await client.query('ROLLBACK'); return jsonError('Choose a valid role.', 400); }
      if (!hasPermission(actor, 'roles.manage')) { await client.query('ROLLBACK'); return jsonError('Role assignment permission required.', 403); }
      if (actor.role !== 'superadmin' && roleRank[body.role as Role] >= roleRank[actor.role]) { await client.query('ROLLBACK'); return jsonError('You cannot assign an equal or higher role.', 403); }
      if (body.role === 'superadmin' && actor.role !== 'superadmin') { await client.query('ROLLBACK'); return jsonError('Only Super Admin can assign the Super Admin role.', 403); }
      fields.push(`role=$${values.push(body.role)}`);
      if (body.role === 'superadmin') fields.push(`permissions=$${values.push([])}`);
    }
    if (body.active !== undefined) {
      if (typeof body.active !== 'boolean') { await client.query('ROLLBACK'); return jsonError('Active status must be true or false.', 400); }
      fields.push(`active=$${values.push(body.active)}`, 'auth_version=auth_version+1');
      if (body.active) fields.push('deleted_at=NULL');
    }
    if (body.permissions !== undefined && body.role !== 'superadmin') {
      const grants = body.permissions;
      if (!Array.isArray(grants) || grants.length > 100 || grants.some((permission: unknown) => !isPermission(permission)) || new Set(grants).size !== grants.length) {
        await client.query('ROLLBACK'); return jsonError('One or more permissions are invalid.', 400);
      }
      if (actor.role !== 'superadmin' && grants.some((permission: string) => ownerControlledPermissions.has(permission))) {
        await client.query('ROLLBACK'); return jsonError('Only the owner can assign invoice issuance and financial correction permissions.', 403);
      }
      fields.push(`permissions=$${values.push(grants)}`);
    }
    if (fields.length) {
      fields.push('updated_at=now()');
      values.push(id);
      await client.query(`UPDATE dinex_users SET ${fields.join(',')} WHERE id=$${values.length}`, values);
      if (body.active === false || body.role === 'superadmin' || body.role !== undefined) await client.query('DELETE FROM dinex_sessions WHERE user_id=$1', [id]);
    }
    const updated = await client.query('SELECT id,username,display_name,role,active,permissions,deleted_at FROM dinex_users WHERE id=$1', [id]);
    await client.query('COMMIT');
    const user = updated.rows[0];
    return jsonOk({ user: { id: user.id, username: user.username, name: user.display_name, role: user.role, active: user.active,
      permissions: user.permissions || [], deletedAt: user.deleted_at } });
  } catch (error) {
    await client.query('ROLLBACK');
    if ((error as { code?: string })?.code === '23505') return jsonError('That username is already in use.', 409);
    console.error('Update user failed:', error);
    return jsonError('Could not update user.', 500);
  } finally {
    client.release();
  }
}

export async function DELETE(request: Request, { params }: Context) {
  if (!sameOrigin(request)) return jsonError('Invalid request origin.', 403);
  const actor = await currentUser().catch(() => null);
  if (!actor || !hasPermission(actor, 'users.delete')) return jsonError('Staff account removal permission required.', 403);
  const { id } = await params;
  if (id === actor.id) return jsonError('You cannot remove your own account.', 400);
  const client = await db().connect();
  try {
    await client.query('BEGIN');
    await client.query("SELECT pg_advisory_xact_lock(hashtextextended('dinex-active-superadmin',0))");
    const { rows } = await client.query('SELECT id,role,active,deleted_at FROM dinex_users WHERE id=$1 FOR UPDATE', [id]);
    const target = rows[0];
    if (!target) { await client.query('ROLLBACK'); return jsonError('User not found.', 404); }
    if (!canManageRole(actor.role, target.role)) { await client.query('ROLLBACK'); return jsonError('You cannot remove an account at this role level.', 403); }
    if (target.role === 'superadmin' && target.active && !target.deleted_at) {
      const activeOwners = await client.query("SELECT count(*)::int AS count FROM dinex_users WHERE role='superadmin' AND active=true AND deleted_at IS NULL");
      if (activeOwners.rows[0].count <= 1) { await client.query('ROLLBACK'); return jsonError('The last active Super Admin cannot be removed.', 409); }
    }
    await client.query('UPDATE dinex_users SET active=false,deleted_at=COALESCE(deleted_at,now()),auth_version=auth_version+1,updated_at=now() WHERE id=$1', [id]);
    await client.query('DELETE FROM dinex_sessions WHERE user_id=$1', [id]);
    await client.query('COMMIT');
    return jsonOk({ removed: true, retainedForAudit: true });
  } catch (error) {
    await client.query('ROLLBACK');
    console.error('Remove user failed:', error);
    return jsonError('Could not remove staff access.', 500);
  } finally {
    client.release();
  }
}
