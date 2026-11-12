import type { PoolClient } from 'pg';
import type { AuthUser } from './auth';

type UserRow = {
  id: string;
  username: string;
  display_name: string;
  role: AuthUser['role'];
  active: boolean;
  permissions: string[];
  auth_version: number;
  deleted_at: Date | string | null;
};
type UserRoleState = Pick<UserRow, 'role' | 'active' | 'deleted_at'>;

export class UserAccessChangedError extends Error {
  constructor() {
    super('Your account access changed. Sign in again and retry.');
    this.name = 'UserAccessChangedError';
  }
}

export class LastActiveSuperAdminError extends Error {
  constructor() {
    super('At least one active Super Admin must remain.');
    this.name = 'LastActiveSuperAdminError';
  }
}

function isActiveSuperAdmin(user: UserRoleState) {
  return user.role === 'superadmin' && user.active && user.deleted_at === null;
}

/** Serialize account administration and reload the actor/target under row locks. */
export async function lockUserManagementContext(client: PoolClient, actor: AuthUser, targetId?: string) {
  await client.query("SELECT pg_advisory_xact_lock(hashtextextended('dinex-active-superadmin',0))");

  const ids = [...new Set([actor.id, targetId].filter((id): id is string => Boolean(id)))].sort();
  const { rows } = await client.query<UserRow>(`SELECT id,username,display_name,role,active,permissions,auth_version,deleted_at
    FROM dinex_users WHERE id=ANY($1::uuid[]) ORDER BY id FOR UPDATE`, [ids]);
  const actorRow = rows.find((row) => row.id === actor.id);
  if (!actorRow || !actorRow.active || actorRow.deleted_at !== null || actorRow.role !== actor.role || actorRow.auth_version !== actor.authVersion) {
    throw new UserAccessChangedError();
  }

  const currentActor: AuthUser = {
    id: actorRow.id,
    username: actorRow.username,
    displayName: actorRow.display_name,
    role: actorRow.role,
    active: actorRow.active,
    permissions: actorRow.permissions ?? [],
    authVersion: actorRow.auth_version,
  };

  return { actor: currentActor, target: targetId ? rows.find((row) => row.id === targetId) ?? null : null };
}

/** Check the resulting count from persisted state while the account lock is held. */
export async function assertActiveSuperAdminRemains(
  client: PoolClient,
  target: UserRow | null,
  nextState: UserRoleState | null,
) {
  const { rows } = await client.query<{ count: number }>(`SELECT count(*)::int AS count FROM dinex_users
    WHERE role='superadmin' AND active=true AND deleted_at IS NULL`);
  requireActiveSuperAdminCount(Number(rows[0].count), target, nextState);
}

export function activeSuperAdminCountAfterChange(
  currentCount: number,
  target: UserRoleState | null,
  nextState: UserRoleState | null,
) {
  return currentCount - Number(target ? isActiveSuperAdmin(target) : false) + Number(nextState ? isActiveSuperAdmin(nextState) : false);
}

export function requireActiveSuperAdminCount(
  currentCount: number,
  target: UserRoleState | null,
  nextState: UserRoleState | null,
) {
  if (activeSuperAdminCountAfterChange(currentCount, target, nextState) < 1) throw new LastActiveSuperAdminError();
}
