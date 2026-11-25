import type { PoolClient } from 'pg';

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export async function lockCashbookAccount(client: PoolClient, accountId: unknown, method?: unknown) {
  if (typeof accountId !== 'string' || !uuidPattern.test(accountId)) throw new Error('Choose an active cashbook account.');
  const result = await client.query('SELECT id,account_type FROM dinex_cashbook_accounts WHERE id=$1 AND active=true FOR SHARE', [accountId]);
  const account = result.rows[0];
  if (!account) throw new Error('Choose an active cashbook account.');
  if (method === 'cash' && account.account_type !== 'cash') throw new Error('Choose a cash account for cash transactions.');
  if ((method === 'bank' || method === 'upi') && account.account_type !== 'bank') throw new Error('Choose a bank account for bank or UPI transactions.');
  return account;
}
