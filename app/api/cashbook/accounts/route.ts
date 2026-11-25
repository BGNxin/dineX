import { currentUser, db, sameOrigin } from '@/lib/server/auth';
import { hasPermission } from '@/lib/server/permissions';
import { asRecord, jsonBodyLimited, requiredText, validDate, validMoney } from '@/lib/server/operations';
import { jsonError, jsonOk } from '@/lib/server/http';
import { cashbookEvents } from '@/lib/server/cashbook-events';

export async function GET() {
  const actor = await currentUser().catch(() => null);
  if (!actor || !(['cashbook.view', 'cashbook.create', 'payments.view', 'payments.record', 'billing.view', 'purchases.view', 'purchases.create'].some((permission) => hasPermission(actor, permission)))) return jsonError('Cashbook account access required.', 403);
  try {
    const [accounts, legacy] = await Promise.all([
      db().query(`${cashbookEvents} SELECT a.id,a.name,a.account_type AS "accountType",a.bank_name AS "bankName",a.account_suffix AS "accountSuffix",a.opening_balance::float8 AS "openingBalance",a.opening_direction AS "openingDirection",a.opening_date::text AS "openingDate",a.active,
        COALESCE(sum(CASE WHEN e.direction='in' THEN e.amount ELSE -e.amount END),0)::float8 AS balance
        FROM dinex_cashbook_accounts a LEFT JOIN events e ON e.account_id=a.id GROUP BY a.id ORDER BY a.active DESC,a.name`),
      db().query(`${cashbookEvents} SELECT COALESCE(sum(CASE WHEN direction='in' THEN amount ELSE -amount END),0)::float8 AS balance FROM events WHERE account_id IS NULL`),
    ]);
    return jsonOk({ accounts: accounts.rows, unassignedLegacyBalance: legacy.rows[0]?.balance ?? 0 });
  } catch (error) {
    console.error('Cashbook accounts read failed:', error);
    return jsonError('Could not load cashbook accounts.', 503);
  }
}

export async function POST(request: Request) {
  if (!sameOrigin(request)) return jsonError('Invalid request origin.', 403);
  const actor = await currentUser().catch(() => null);
  if (!actor || !hasPermission(actor, 'cashbook.create')) return jsonError('Cashbook account creation permission required.', 403);
  const client = await db().connect();
  try {
    const body = asRecord(await jsonBodyLimited(request));
    const name = requiredText(body.name, 'Account name', 100, 2);
    if (!['cash', 'bank'].includes(String(body.accountType))) return jsonError('Choose cash or bank account type.', 400);
    const accountType = body.accountType as 'cash' | 'bank';
    const bankName = accountType === 'bank' ? requiredText(body.bankName, 'Bank name', 100, 2) : null;
    const accountSuffix = accountType === 'bank' && body.accountSuffix ? String(body.accountSuffix).trim() : null;
    if (accountSuffix && !/^\d{2,8}$/.test(accountSuffix)) return jsonError('Account suffix must contain 2 to 8 digits.', 400);
    const openingBalance = body.openingBalance === undefined || body.openingBalance === '' ? 0 : validMoney(body.openingBalance, 'Opening balance', true);
    const openingDirection = body.openingDirection === 'out' ? 'out' : 'in';
    const openingDate = validDate(body.openingDate, 'Opening balance date');
    await client.query('BEGIN');
    const account = await client.query(`INSERT INTO dinex_cashbook_accounts(name,account_type,bank_name,account_suffix,opening_balance,opening_direction,opening_date,created_by)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id,name,account_type AS "accountType",bank_name AS "bankName",account_suffix AS "accountSuffix",opening_balance::float8 AS "openingBalance",opening_direction AS "openingDirection",opening_date::text AS "openingDate",active`,
      [name, accountType, bankName, accountSuffix, openingBalance, openingDirection, openingDate, actor.id]);
    await client.query(`INSERT INTO dinex_cashbook_account_events(account_id,actor_user_id,action,changes) VALUES($1,$2,'created',$3::jsonb)`, [account.rows[0].id, actor.id, JSON.stringify({ name, accountType, bankName, accountSuffix, openingBalance, openingDirection, openingDate })]);
    await client.query('COMMIT');
    return jsonOk({ account: account.rows[0] }, 201);
  } catch (error) {
    await client.query('ROLLBACK');
    if ((error as { code?: string }).code === '23505') return jsonError('An account with this name already exists.', 409);
    if (error instanceof Error && error.message === 'PAYLOAD_TOO_LARGE') return jsonError('Request body exceeds the 1 MB limit.', 413);
    const message = error instanceof Error ? error.message : '';
    if (/required|between|characters|valid|YYYY|calendar|greater than|JSON/i.test(message)) return jsonError(message, 400);
    console.error('Cashbook account create failed:', error);
    return jsonError('Could not create cashbook account.', 500);
  } finally { client.release(); }
}
