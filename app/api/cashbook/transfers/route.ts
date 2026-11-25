import { currentUser, db, sameOrigin } from '@/lib/server/auth';
import { hasPermission } from '@/lib/server/permissions';
import { asRecord, idempotencyKey, jsonBodyLimited, offsetFrom, pageResult, requiredText, stableHash, validDate, validMoney } from '@/lib/server/operations';
import { decimalToMinor } from '@/lib/order-domain';
import { jsonError, jsonOk } from '@/lib/server/http';

export async function GET(request: Request) {
  const actor = await currentUser().catch(() => null);
  if (!actor || !hasPermission(actor, 'cashbook.view')) return jsonError('Cashbook access required.', 403);
  const url = new URL(request.url);
  const offset = offsetFrom(url.searchParams.get('offset'));
  const values: unknown[] = [];
  const clauses: string[] = [];
  const accountId = url.searchParams.get('accountId');
  if (accountId) { values.push(accountId); clauses.push(`(t.from_account_id=$${values.length}::uuid OR t.to_account_id=$${values.length}::uuid)`); }
  const from = url.searchParams.get('from'); const to = url.searchParams.get('to');
  for (const [value, op, label] of [[from, '>=', 'Start date'], [to, '<=', 'End date']] as const) if (value) {
    try { values.push(validDate(value, label)); } catch (error) { return jsonError(error instanceof Error ? error.message : 'Invalid date.', 400); }
    clauses.push(`t.occurred_on${op}$${values.length}`);
  }
  if (url.searchParams.get('includeReversed') !== 'true') clauses.push(`t.status='posted'`);
  values.push(51, offset);
  try {
    const result = await db().query(`SELECT t.id,t.transfer_number AS "transferNumber",t.transfer_type AS "transferType",t.amount::float8 AS amount,t.occurred_on::text AS "occurredOn",t.reference,t.description,t.status,t.created_at AS "createdAt",src.id AS "fromAccountId",src.name AS "fromAccount",dst.id AS "toAccountId",dst.name AS "toAccount",u.display_name AS "actorName",r.reason AS "reversalReason"
      FROM dinex_cashbook_transfers t JOIN dinex_cashbook_accounts src ON src.id=t.from_account_id JOIN dinex_cashbook_accounts dst ON dst.id=t.to_account_id LEFT JOIN dinex_users u ON u.id=t.created_by LEFT JOIN dinex_cashbook_transfer_reversals r ON r.transfer_id=t.id
      ${clauses.length ? `WHERE ${clauses.join(' AND ')}` : ''} ORDER BY t.occurred_on DESC,t.transfer_number DESC LIMIT $${values.length - 1} OFFSET $${values.length}`, values);
    const page = pageResult(result.rows, offset);
    return jsonOk({ transfers: page.rows, hasMore: page.hasMore, nextOffset: page.nextOffset });
  } catch (error) {
    console.error('Cashbook transfers read failed:', error);
    return jsonError('Could not load transfers.', 503);
  }
}

export async function POST(request: Request) {
  if (!sameOrigin(request)) return jsonError('Invalid request origin.', 403);
  const actor = await currentUser().catch(() => null);
  if (!actor || !hasPermission(actor, 'cashbook.create')) return jsonError('Cashbook transfer permission required.', 403);
  const client = await db().connect();
  let key: string | null = null; let hash: string | null = null;
  try {
    const body = asRecord(await jsonBodyLimited(request));
    if (typeof body.fromAccountId !== 'string' || typeof body.toAccountId !== 'string') return jsonError('Choose both accounts.', 400);
    if (!['transfer', 'deposit', 'withdrawal'].includes(String(body.transferType))) return jsonError('Choose a transfer, deposit or withdrawal.', 400);
    const transferType = body.transferType as 'transfer' | 'deposit' | 'withdrawal';
    const amountPaise = decimalToMinor(body.amount, 'Amount', 100000000000);
    if (amountPaise <= 0) return jsonError('Amount must be greater than zero.', 400);
    const occurredOn = validDate(body.occurredOn, 'Transfer date');
    const description = requiredText(body.description, 'Description', 500, 3);
    const reference = typeof body.reference === 'string' ? body.reference.trim().slice(0, 160) : '';
    if (body.reference !== undefined && typeof body.reference !== 'string') return jsonError('Reference must be text.', 400);
    key = idempotencyKey(body.idempotencyKey);
    hash = stableHash({ fromAccountId: body.fromAccountId, toAccountId: body.toAccountId, transferType, amount: amountPaise, occurredOn, description, reference });
    await client.query('BEGIN');
    const duplicate = await client.query('SELECT id,request_hash FROM dinex_cashbook_transfers WHERE idempotency_key=$1 FOR UPDATE', [key]);
    if (duplicate.rows[0]) {
      if (duplicate.rows[0].request_hash !== hash) { await client.query('ROLLBACK'); return jsonError('This idempotency key was used for a different transfer.', 409); }
      await client.query('COMMIT');
      return jsonOk({ transferId: duplicate.rows[0].id, duplicate: true });
    }
    if (body.fromAccountId === body.toAccountId) { await client.query('ROLLBACK'); return jsonError('An account cannot transfer money to itself.', 400); }
    const accounts = await client.query('SELECT id,account_type,active FROM dinex_cashbook_accounts WHERE id=ANY($1::uuid[]) ORDER BY id FOR UPDATE', [[body.fromAccountId, body.toAccountId]]);
    if (accounts.rowCount !== 2) { await client.query('ROLLBACK'); return jsonError('Choose two existing distinct accounts.', 404); }
    const source = accounts.rows.find(row => row.id === body.fromAccountId);
    const destination = accounts.rows.find(row => row.id === body.toAccountId);
    if (!source || !destination || source.id === destination.id) { await client.query('ROLLBACK'); return jsonError('An account cannot transfer money to itself.', 400); }
    if (!source.active || !destination.active) { await client.query('ROLLBACK'); return jsonError('Transfers require active accounts.', 409); }
    if (transferType === 'deposit' && (source.account_type !== 'cash' || destination.account_type !== 'bank')) { await client.query('ROLLBACK'); return jsonError('A deposit moves funds from cash to bank.', 400); }
    if (transferType === 'withdrawal' && (source.account_type !== 'bank' || destination.account_type !== 'cash')) { await client.query('ROLLBACK'); return jsonError('A withdrawal moves funds from bank to cash.', 400); }
    const inserted = await client.query(`INSERT INTO dinex_cashbook_transfers(from_account_id,to_account_id,transfer_type,amount,occurred_on,reference,description,idempotency_key,request_hash,created_by)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id,transfer_number AS "transferNumber"`, [body.fromAccountId, body.toAccountId, transferType, amountPaise / 100, occurredOn, reference || null, description, key, hash, actor.id]);
    await client.query(`INSERT INTO dinex_cashbook_transfer_events(transfer_id,actor_user_id,action,reason) VALUES($1,$2,'posted',$3)`, [inserted.rows[0].id, actor.id, description]);
    await client.query('COMMIT');
    return jsonOk({ transferId: inserted.rows[0].id, transferNumber: inserted.rows[0].transferNumber, duplicate: false }, 201);
  } catch (error) {
    await client.query('ROLLBACK');
    if (error instanceof Error && error.message === 'PAYLOAD_TOO_LARGE') return jsonError('Request body exceeds the 1 MB limit.', 413);
    if ((error as { code?: string }).code === '23505' && key && hash) {
      const prior = await db().query('SELECT id,request_hash FROM dinex_cashbook_transfers WHERE idempotency_key=$1', [key]);
      if (prior.rows[0]) return prior.rows[0].request_hash === hash ? jsonOk({ transferId: prior.rows[0].id, duplicate: true }) : jsonError('This idempotency key was used for a different transfer.', 409);
    }
    const message = error instanceof Error ? error.message : '';
    if (/required|between|characters|valid|greater than|idempotency|JSON/i.test(message)) return jsonError(message, 400);
    console.error('Cashbook transfer failed:', error);
    return jsonError('Could not record transfer.', 500);
  } finally { client.release(); }
}
