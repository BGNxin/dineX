import { currentUser, db, sameOrigin } from '@/lib/server/auth';
import { hasPermission } from '@/lib/server/permissions';
import { asRecord, jsonBodyLimited, requiredText } from '@/lib/server/operations';
import { jsonError, jsonOk } from '@/lib/server/http';

type Context = { params: Promise<{ id: string }> };

export async function GET(_request: Request, { params }: Context) {
  const actor = await currentUser().catch(() => null);
  if (!actor || !hasPermission(actor, 'cashbook.view')) return jsonError('Cashbook access required.', 403);
  const { id } = await params;
  try {
    const [account, events] = await Promise.all([
      db().query(`SELECT id,name,account_type AS "accountType",bank_name AS "bankName",account_suffix AS "accountSuffix",opening_balance::float8 AS "openingBalance",opening_direction AS "openingDirection",opening_date::text AS "openingDate",active,created_at AS "createdAt",updated_at AS "updatedAt" FROM dinex_cashbook_accounts WHERE id=$1`, [id]),
      db().query(`SELECT e.action,e.changes,e.created_at AS "createdAt",u.display_name AS "actorName" FROM dinex_cashbook_account_events e LEFT JOIN dinex_users u ON u.id=e.actor_user_id WHERE e.account_id=$1 ORDER BY e.created_at DESC`, [id]),
    ]);
    if (!account.rows[0]) return jsonError('Cashbook account not found.', 404);
    return jsonOk({ account: account.rows[0], history: events.rows });
  } catch (error) {
    console.error('Cashbook account detail failed:', error);
    return jsonError('Could not load account history.', 503);
  }
}

export async function PATCH(request: Request, { params }: Context) {
  if (!sameOrigin(request)) return jsonError('Invalid request origin.', 403);
  const actor = await currentUser().catch(() => null);
  if (!actor || !hasPermission(actor, 'cashbook.update')) return jsonError('Cashbook account management permission required.', 403);
  const { id } = await params;
  const client = await db().connect();
  try {
    const body = asRecord(await jsonBodyLimited(request));
    await client.query('BEGIN');
    const found = await client.query('SELECT id,name,account_type,bank_name,account_suffix,active FROM dinex_cashbook_accounts WHERE id=$1 FOR UPDATE', [id]);
    if (!found.rows[0]) { await client.query('ROLLBACK'); return jsonError('Cashbook account not found.', 404); }
    const old = found.rows[0];
    const name = body.name === undefined ? old.name : requiredText(body.name, 'Account name', 100, 2);
    const active = body.active === undefined ? old.active : body.active;
    if (typeof active !== 'boolean') { await client.query('ROLLBACK'); return jsonError('Account active status must be true or false.', 400); }
    const bankName = old.account_type === 'bank' ? (body.bankName === undefined ? old.bank_name : requiredText(body.bankName, 'Bank name', 100, 2)) : null;
    const accountSuffix = old.account_type === 'bank' ? (body.accountSuffix === undefined ? old.account_suffix : body.accountSuffix ? String(body.accountSuffix).trim() : null) : null;
    if (accountSuffix && !/^\d{2,8}$/.test(accountSuffix)) { await client.query('ROLLBACK'); return jsonError('Account suffix must contain 2 to 8 digits.', 400); }
    if (body.openingBalance !== undefined || body.openingDirection !== undefined || body.openingDate !== undefined || body.accountType !== undefined) { await client.query('ROLLBACK'); return jsonError('Opening balance and account type are immutable. Record a correction as a transaction.', 409); }
    const changes = { before: { name: old.name, active: old.active, bankName: old.bank_name, accountSuffix: old.account_suffix }, after: { name, active, bankName, accountSuffix } };
    const account = await client.query(`UPDATE dinex_cashbook_accounts SET name=$2,active=$3,bank_name=$4,account_suffix=$5,updated_at=now() WHERE id=$1
      RETURNING id,name,account_type AS "accountType",bank_name AS "bankName",account_suffix AS "accountSuffix",opening_balance::float8 AS "openingBalance",opening_direction AS "openingDirection",opening_date::text AS "openingDate",active`, [id, name, active, bankName, accountSuffix]);
    const action = !old.active && active ? 'reactivated' : old.active && !active ? 'deactivated' : 'updated';
    await client.query('INSERT INTO dinex_cashbook_account_events(account_id,actor_user_id,action,changes) VALUES($1,$2,$3,$4::jsonb)', [id, actor.id, action, JSON.stringify(changes)]);
    await client.query('COMMIT');
    return jsonOk({ account: account.rows[0] });
  } catch (error) {
    await client.query('ROLLBACK');
    if ((error as { code?: string }).code === '23505') return jsonError('An account with this name already exists.', 409);
    if (error instanceof Error && error.message === 'PAYLOAD_TOO_LARGE') return jsonError('Request body exceeds the 1 MB limit.', 413);
    const message = error instanceof Error ? error.message : '';
    if (/required|between|characters|JSON/i.test(message)) return jsonError(message, 400);
    console.error('Cashbook account update failed:', error);
    return jsonError('Could not update cashbook account.', 500);
  } finally { client.release(); }
}
