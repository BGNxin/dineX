import { currentUser, db, sameOrigin } from '@/lib/server/auth';
import { hasPermission } from '@/lib/server/permissions';
import { asRecord, idempotencyKey, jsonBodyLimited, offsetFrom, pageResult, requiredText, stableHash, validDate } from '@/lib/server/operations';
import { decimalToMinor } from '@/lib/order-domain';
import { jsonError, jsonOk } from '@/lib/server/http';

import { cashbookEvents } from '@/lib/server/cashbook-events';
import { lockCashbookAccount } from '@/lib/server/cashbook-account';

export async function GET(request: Request) {
  const actor = await currentUser().catch(() => null);
  if (!actor || !hasPermission(actor, 'cashbook.view')) return jsonError('Cashbook access required.', 403);
  const params = new URL(request.url).searchParams;
  const offset = offsetFrom(params.get('offset'));
  const query = params.get('q')?.trim().slice(0, 100) ?? '';
  const direction = params.get('direction');
  const accountId = params.get('accountId');
  const clauses: string[] = [];
  const values: unknown[] = [];
  if (query) { values.push(`%${query.replace(/[\\%_]/g, '\\$&')}%`); clauses.push(`(category ILIKE $${values.length} ESCAPE '\\' OR reference ILIKE $${values.length} ESCAPE '\\' OR description ILIKE $${values.length} ESCAPE '\\' OR COALESCE(actor_name,'') ILIKE $${values.length} ESCAPE '\\')`); }
  if (direction === 'in' || direction === 'out') { values.push(direction); clauses.push(`direction=$${values.length}`); }
  if (accountId) { values.push(accountId); clauses.push(`account_id=$${values.length}::uuid`); }
  for (const [key, operator] of [['from','>='],['to','<=']] as const) {
    const date = params.get(key);
    if (date) { try { values.push(validDate(date, key === 'from' ? 'Start date' : 'End date')); } catch (error) { return jsonError(error instanceof Error ? error.message : 'Invalid date.', 400); } clauses.push(`occurred_on${operator}$${values.length}`); }
  }
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  try {
    const pool = db();
    const [summary, entries] = await Promise.all([
      pool.query(`${cashbookEvents} SELECT COALESCE(sum(CASE WHEN direction='in' THEN amount ELSE -amount END),0)::float8 AS balance,
        COALESCE(sum(amount) FILTER(WHERE direction='in' AND source NOT IN ('transfer','transfer-reversal')),0)::float8 AS inflow,
        COALESCE(sum(amount) FILTER(WHERE direction='out' AND source NOT IN ('transfer','transfer-reversal')),0)::float8 AS outflow,
        COALESCE(sum(CASE WHEN (a.account_type='cash' OR (e.account_id IS NULL AND e.method='cash')) AND e.direction='in' THEN e.amount WHEN (a.account_type='cash' OR (e.account_id IS NULL AND e.method='cash')) AND e.direction='out' THEN -e.amount ELSE 0 END),0)::float8 AS cash_balance
        FROM events e LEFT JOIN dinex_cashbook_accounts a ON a.id=e.account_id`),
      pool.query(`${cashbookEvents} SELECT id,source,source_id AS "sourceId",account_id AS "accountId",account_name AS "accountName",direction AS kind,category,amount::float8 AS amount,method,reference,description AS note,occurred_on::text AS date,created_at AS "createdAt",actor_name AS "actorName",reversed
        FROM events ${where} ORDER BY occurred_on DESC,created_at DESC,sort_number DESC,id DESC LIMIT $${values.length + 1} OFFSET $${values.length + 2}`,
        [...values, 51, offset]),
    ]);
    const page = pageResult(entries.rows, offset);
    const accountBalances = await pool.query(`${cashbookEvents} SELECT a.id,a.name,a.account_type AS "accountType",COALESCE(sum(CASE WHEN e.direction='in' THEN e.amount ELSE -e.amount END),0)::float8 AS balance FROM dinex_cashbook_accounts a LEFT JOIN events e ON e.account_id=a.id GROUP BY a.id ORDER BY a.name`);
    return jsonOk({ summary: summary.rows[0], accounts: accountBalances.rows, entries: page.rows, hasMore: page.hasMore, nextOffset: page.nextOffset });
  } catch (error) {
    console.error('Cashbook read failed:', error);
    return jsonError('Could not load the PostgreSQL cashbook.', 503);
  }
}

export async function POST(request: Request) {
  if (!sameOrigin(request)) return jsonError('Invalid request origin.', 403);
  const actor = await currentUser().catch(() => null);
  if (!actor || !hasPermission(actor, 'cashbook.create')) return jsonError('Cashbook entry permission required.', 403);
  let key: string | null = null; let hash: string | null = null;
  try {
    const body = asRecord(await jsonBodyLimited(request));
    if (typeof body.accountId !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(body.accountId)) return jsonError('Choose an active cashbook account for this inflow.', 400);
    if (body.direction !== 'in') return jsonError('Outflows must be recorded through the Expenses workflow to avoid duplicate entries.', 400);
    const category = requiredText(body.category, 'Cashbook category', 80, 2);
    const amountPaise = decimalToMinor(body.amount, 'Amount', 100000000000);
    if (amountPaise <= 0) return jsonError('Amount must be greater than zero.', 400);
    if (typeof body.method !== 'string' || !['cash','upi','bank','other'].includes(body.method)) return jsonError('Choose a supported payment method.', 400);
    const occurredOn = validDate(body.occurredOn, 'Transaction date');
    const note = requiredText(body.note, 'Description', 500, 3);
    const reference = typeof body.reference === 'string' ? body.reference.trim().slice(0, 160) : '';
    if (body.reference !== undefined && typeof body.reference !== 'string') return jsonError('Reference must be text.', 400);
    key = idempotencyKey(body.idempotencyKey);
    hash = stableHash({ accountId: body.accountId, direction: body.direction, category, amount: amountPaise, method: body.method, occurredOn, note, reference });
    const client = await db().connect();
    try {
      await client.query('BEGIN');
      const prior = await client.query('SELECT id,request_hash FROM dinex_cashbook_entries WHERE idempotency_key=$1 FOR UPDATE', [key]);
      if (prior.rows[0]) {
        if (prior.rows[0].request_hash !== hash) { await client.query('ROLLBACK'); return jsonError('This cashbook key was used for a different entry.', 409); }
        await client.query('COMMIT');
        const result = await client.query(`SELECT id,entry_number AS "entryNumber",direction,category,amount::float8 AS amount,method,reference,note,occurred_on::text AS "occurredOn",created_at AS "createdAt" FROM dinex_cashbook_entries WHERE id=$1`, [prior.rows[0].id]);
        return jsonOk({ entry: result.rows[0], duplicate: true });
      }
      await lockCashbookAccount(client, body.accountId, body.method);
      const { rows } = await client.query(`INSERT INTO dinex_cashbook_entries(direction,category,amount,method,account_id,reference,note,occurred_on,idempotency_key,request_hash,created_by)
        VALUES('in',$1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id,entry_number AS "entryNumber",direction,category,amount::float8 AS amount,method,reference,note,occurred_on::text AS "occurredOn",created_at AS "createdAt"`,
        [category, amountPaise / 100, body.method, body.accountId, reference || null, note, occurredOn, key, hash, actor.id]);
      await client.query(`INSERT INTO dinex_cashbook_entry_events(entry_id,actor_user_id,action,reason) VALUES($1,$2,'posted',$3)`, [rows[0].id, actor.id, note]);
      await client.query('COMMIT');
      return jsonOk({ entry: rows[0], duplicate: false }, 201);
    } catch (error) { await client.query('ROLLBACK'); throw error; }
    finally { client.release(); }
  } catch (error) {
    if (error instanceof Error && error.message === 'PAYLOAD_TOO_LARGE') return jsonError('Request body exceeds the 1 MB limit.', 413);
    const message = error instanceof Error ? error.message : '';
    if (/required|between|characters|valid|account|YYYY|calendar|greater than|idempotency|JSON/i.test(message)) return jsonError(message, 400);
    if ((error as { code?: string }).code === '23505' && key && hash) {
      const prior = await db().query('SELECT id,request_hash FROM dinex_cashbook_entries WHERE idempotency_key=$1', [key]);
      if (prior.rows[0]) return prior.rows[0].request_hash === hash ? jsonOk({ id: prior.rows[0].id, duplicate: true }) : jsonError('This cashbook key was used for a different entry.', 409);
    }
    console.error('Cashbook entry failed:', error);
    return jsonError('Could not record the cashbook entry.', 500);
  }
}
