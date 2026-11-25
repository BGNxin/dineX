import { currentUser, db } from '@/lib/server/auth';
import { hasPermission } from '@/lib/server/permissions';
import { validDate } from '@/lib/server/operations';
import { jsonError, jsonOk } from '@/lib/server/http';
import { cashbookEvents } from '@/lib/server/cashbook-events';

export async function GET(request: Request) {
  const actor = await currentUser().catch(() => null);
  if (!actor || !hasPermission(actor, 'cashbook.view')) return jsonError('Cashbook access required.', 403);
  const params = new URL(request.url).searchParams;
  let date: string;
  try { date = validDate(params.get('date') ?? new Date().toLocaleDateString('en-CA'), 'Closing date'); }
  catch (error) { return jsonError(error instanceof Error ? error.message : 'Invalid closing date.', 400); }
  try {
    const { rows } = await db().query(`${cashbookEvents}
      SELECT a.id,a.name,a.account_type AS "accountType",a.active,
        COALESCE(sum(e.amount) FILTER(WHERE e.occurred_on<$1 AND e.direction='in'),0)::float8 AS "priorInflow",
        COALESCE(sum(e.amount) FILTER(WHERE e.occurred_on<$1 AND e.direction='out'),0)::float8 AS "priorOutflow",
        COALESCE(sum(e.amount) FILTER(WHERE e.occurred_on=$1 AND e.direction='in'),0)::float8 AS "dayInflow",
        COALESCE(sum(e.amount) FILTER(WHERE e.occurred_on=$1 AND e.direction='out'),0)::float8 AS "dayOutflow",
        COALESCE(sum(CASE WHEN e.direction='in' THEN e.amount ELSE -e.amount END),0)::float8 AS "closingBalance"
      FROM dinex_cashbook_accounts a LEFT JOIN events e ON e.account_id=a.id AND e.occurred_on<=$1
      GROUP BY a.id ORDER BY a.active DESC,a.name`, [date]);
    const unassigned = await db().query(`${cashbookEvents} SELECT COALESCE(sum(CASE WHEN direction='in' THEN amount ELSE -amount END),0)::float8 AS balance FROM events WHERE account_id IS NULL AND occurred_on<=$1`, [date]);
    return jsonOk({ date, accounts: rows, unassignedLegacyBalance: unassigned.rows[0]?.balance ?? 0, reconciled: false });
  } catch (error) {
    console.error('Cashbook daily close failed:', error);
    return jsonError('Could not calculate daily closing balances.', 503);
  }
}
