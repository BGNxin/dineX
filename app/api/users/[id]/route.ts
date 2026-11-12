import type { Role } from '@/lib/data';
import { db, canManageRole, currentUser, roleRank, sameOrigin } from '@/lib/server/auth';
import { hasPermission, isPermission } from '@/lib/server/permissions';
import { ownerControlledPermissions } from '@/lib/permissions';
import { jsonError, jsonOk } from '@/lib/server/http';
import { assertActiveSuperAdminRemains, LastActiveSuperAdminError, lockUserManagementContext, UserAccessChangedError } from '@/lib/server/user-administration';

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
    const context = await lockUserManagementContext(client, actor, id);
    const currentActor = context.actor;
    const target = context.target;
    if (!target) { await client.query('ROLLBACK'); return jsonError('User not found.', 404); }
    if (target.deleted_at && body.active !== true) { await client.query('ROLLBACK'); return jsonError('Restore this staff account before editing it.', 409); }
    if (!hasPermission(currentActor, 'users.update')) { await client.query('ROLLBACK'); return jsonError('Staff account update permission required.', 403); }
    if (!canManageRole(currentActor.role, target.role)) { await client.query('ROLLBACK'); return jsonError('You cannot manage an account at this role level.', 403); }
    if (body.role !== undefined && !roles.includes(body.role as Role)) { await client.query('ROLLBACK'); return jsonError('Choose a valid role.', 400); }
    if (body.active !== undefined && typeof body.active !== 'boolean') { await client.query('ROLLBACK'); return jsonError('Active status must be true or false.', 400); }
    const nextRole = (body.role ?? target.role) as Role;
    const nextActive = body.active === undefined ? target.active : body.active;
    const nextDeletedAt = body.active === true ? null : target.deleted_at;
    await assertActiveSuperAdminRemains(client, target, { role: nextRole, active: nextActive, deleted_at: nextDeletedAt });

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
      if (!hasPermission(currentActor, 'roles.manage')) { await client.query('ROLLBACK'); return jsonError('Role assignment permission required.', 403); }
      if (currentActor.role !== 'superadmin' && roleRank[body.role as Role] >= roleRank[currentActor.role]) { await client.query('ROLLBACK'); return jsonError('You cannot assign an equal or higher role.', 403); }
      if (body.role === 'superadmin' && currentActor.role !== 'superadmin') { await client.query('ROLLBACK'); return jsonError('Only Super Admin can assign the Super Admin role.', 403); }
      fields.push(`role=$${values.push(body.role)}`);
      if (body.role === 'superadmin') fields.push(`permissions=$${values.push([])}`);
    }
    if (body.active !== undefined) {
      fields.push(`active=$${values.push(body.active)}`, 'auth_version=auth_version+1');
      if (body.active) fields.push('deleted_at=NULL');
    }
    if (body.permissions !== undefined && body.role !== 'superadmin') {
      const grants = body.permissions;
      if (!Array.isArray(grants) || grants.length > 100 || grants.some((permission: unknown) => !isPermission(permission)) || new Set(grants).size !== grants.length) {
        await client.query('ROLLBACK'); return jsonError('One or more permissions are invalid.', 400);
      }
      if (currentActor.role !== 'superadmin' && grants.some((permission: string) => ownerControlledPermissions.has(permission))) {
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
    if (error instanceof LastActiveSuperAdminError) return jsonError(error.message, 409);
    if (error instanceof UserAccessChangedError) return jsonError(error.message, 403);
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
    const context = await lockUserManagementContext(client, actor, id);
    const currentActor = context.actor;
    const target = context.target;
    if (!target) { await client.query('ROLLBACK'); return jsonError('User not found.', 404); }
    if (!hasPermission(currentActor, 'users.delete')) { await client.query('ROLLBACK'); return jsonError('Staff account removal permission required.', 403); }
    if (!canManageRole(currentActor.role, target.role)) { await client.query('ROLLBACK'); return jsonError('You cannot remove an account at this role level.', 403); }
    await assertActiveSuperAdminRemains(client, target, { role: target.role, active: false, deleted_at: target.deleted_at ?? new Date() });
    await client.query('UPDATE dinex_users SET active=false,deleted_at=COALESCE(deleted_at,now()),auth_version=auth_version+1,updated_at=now() WHERE id=$1', [id]);
    await client.query('DELETE FROM dinex_sessions WHERE user_id=$1', [id]);
    await client.query('COMMIT');
    return jsonOk({ removed: true, retainedForAudit: true });
  } catch (error) {
    await client.query('ROLLBACK');
    if (error instanceof LastActiveSuperAdminError) return jsonError(error.message, 409);
    if (error instanceof UserAccessChangedError) return jsonError(error.message, 403);
    console.error('Remove user failed:', error);
    return jsonError('Could not remove staff access.', 500);
  } finally {
    client.release();
  }
}
