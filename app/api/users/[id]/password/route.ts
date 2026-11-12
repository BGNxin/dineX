import { db, currentUser, canManageRole, hashPassword, validPassword, sameOrigin, jsonBody } from '@/lib/server/auth';
import { hasPermission } from '@/lib/server/permissions';
import { jsonError, jsonOk } from '@/lib/server/http';
import { lockUserManagementContext, UserAccessChangedError } from '@/lib/server/user-administration';

type Context = { params: Promise<{ id: string }> };

export async function POST(request: Request, { params }: Context) {
  if (!sameOrigin(request)) return jsonError('Invalid request origin.', 403);
  const actor = await currentUser().catch(() => null);
  if (!actor || !hasPermission(actor, 'users.update')) return jsonError('Staff account update permission required.', 403);

  const { id } = await params;
  if (id === actor.id) return jsonError('Use Change my password for your own account.', 400);
  const body = await jsonBody(request);
  if (!validPassword(body?.newPassword)) return jsonError('Password must be 8 to 128 characters.', 400);
  const passwordHash = await hashPassword(body.newPassword);

  const client = await db().connect();
  try {
    await client.query('BEGIN');
    const context = await lockUserManagementContext(client, actor, id);
    if (!hasPermission(context.actor, 'users.update')) {
      await client.query('ROLLBACK');
      return jsonError('Staff account update permission required.', 403);
    }
    const target = context.target;
    if (!target) { await client.query('ROLLBACK'); return jsonError('User not found.', 404); }
    if (target.deleted_at || !canManageRole(context.actor.role, target.role)) {
      await client.query('ROLLBACK');
      return jsonError('You can reset passwords only for active users at a lower role level.', 403);
    }

    await client.query('UPDATE dinex_users SET password_hash=$2,auth_version=auth_version+1,updated_at=now() WHERE id=$1', [id, passwordHash]);
    await client.query('DELETE FROM dinex_sessions WHERE user_id=$1', [id]);
    await client.query('COMMIT');
    return jsonOk({ ok: true, sessionsRevoked: true });
  } catch (error) {
    await client.query('ROLLBACK');
    if (error instanceof UserAccessChangedError) return jsonError(error.message, 403);
    console.error('Reset password failed:', error);
    return jsonError('Could not reset password.', 500);
  } finally {
    client.release();
  }
}
