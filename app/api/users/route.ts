import type { Role } from '@/lib/data';
import { db, canManageRole, currentUser, hashPassword, roleRank, sameOrigin, validUsername } from '@/lib/server/auth';
import { hasPermission, isPermission } from '@/lib/server/permissions';
import { ownerControlledPermissions } from '@/lib/permissions';
import { jsonError, jsonOk } from '@/lib/server/http';

const roles: Role[] = ['superadmin', 'admin', 'manager', 'staff'];

export async function GET() {
  try {
    const actor = await currentUser().catch(() => null);
    if (!actor || !hasPermission(actor, 'users.view')) return jsonError('Staff account access required.', 403);
    const { rows } = await db().query(`SELECT id,username,display_name,role,active,permissions,deleted_at,created_at
      FROM dinex_users ORDER BY CASE role WHEN 'superadmin' THEN 0 WHEN 'admin' THEN 1 WHEN 'manager' THEN 2 ELSE 3 END,display_name`);
    const users = rows.filter((row) => row.id === actor.id || canManageRole(actor.role, row.role))
      .map((row) => ({ id: row.id, username: row.username, name: row.display_name, role: row.role, active: row.active,
        permissions: row.permissions || [], deletedAt: row.deleted_at, createdAt: row.created_at }));
    return jsonOk({ users });
  } catch (error) {
    console.error('List users failed:', error);
    return jsonError('Could not load staff accounts. Check database migration.', 503);
  }
}

export async function POST(request: Request) {
  if (!sameOrigin(request)) return jsonError('Invalid request origin.', 403);
  const actor = await currentUser().catch(() => null);
  if (!actor || !hasPermission(actor, 'users.create')) return jsonError('Staff account creation permission required.', 403);
  const body = await request.json().catch(() => null);
  const username = typeof body?.username === 'string' ? body.username.trim().toLowerCase() : '';
  const name = typeof body?.name === 'string' ? body.name.trim() : '';
  const role = body?.role as Role;
  const selected = body?.permissions ?? [];
  if (!validUsername(username) || name.length < 2 || name.length > 100 || !roles.includes(role)) return jsonError('Enter a valid username, name and role.', 400);
  if (!hasPermission(actor, 'roles.manage') && role !== 'staff') return jsonError('Role assignment permission required.', 403);
  if (actor.role !== 'superadmin' && roleRank[role] >= roleRank[actor.role]) return jsonError('You can create only lower-ranked accounts.', 403);
  if (!Array.isArray(selected) || selected.length > 100 || selected.some((permission: unknown) => !isPermission(permission)) || new Set(selected).size !== selected.length) return jsonError('One or more permissions are invalid.', 400);
  if (actor.role !== 'superadmin' && selected.some((permission: string) => ownerControlledPermissions.has(permission))) return jsonError('Only the owner can assign invoice issuance and financial correction permissions.', 403);
  if (role === 'superadmin' && selected.length) return jsonError('Super Admin permissions are unrestricted and do not need individual grants.', 400);

  try {
    const passwordHash = await hashPassword('demopsps@');
    const { rows } = await db().query(`INSERT INTO dinex_users(username,display_name,role,password_hash,permissions,created_by)
      VALUES($1,$2,$3,$4,$5,$6) RETURNING id,username,display_name,role,active,permissions,created_at`,
    [username, name, role, passwordHash, selected, actor.id]);
    const user = rows[0];
    return jsonOk({ user: { id: user.id, username: user.username, name: user.display_name, role: user.role,
      active: user.active, permissions: user.permissions, createdAt: user.created_at }, initialPassword: 'demopsps@' }, 201);
  } catch (error) {
    if ((error as { code?: string })?.code === '23505') return jsonError('That username is already in use.', 409);
    console.error('Create user failed:', error);
    return jsonError('Could not create user.', 500);
  }
}
