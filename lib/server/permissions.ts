import type { AuthUser } from './auth';
import { allPermissions, hasUserPermission } from '../permissions.ts';

export function hasPermission(user: AuthUser, permission: string) {
  return hasUserPermission(user, permission);
}

export function isPermission(permission: unknown): permission is string {
  return typeof permission === 'string' && allPermissions.has(permission);
}
