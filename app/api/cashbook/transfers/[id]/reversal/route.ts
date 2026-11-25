import { currentUser, db, sameOrigin } from '@/lib/server/auth';
import { hasPermission } from '@/lib/server/permissions';
import { asRecord, jsonBodyLimited, requiredText } from '@/lib/server/operations';
import { jsonError, jsonOk } from '@/lib/server/http';

type Context = { params: Promise<{ id: string }> };

export async function POST(request: Request, { params }: Context) {
  if (!sameOrigin(request)) return jsonError('Invalid request origin.', 403);
  const actor = await currentUser().catch(() => null);
  if (!actor || !hasPermission(actor, 'cashbook.update')) return jsonError('Cashbook correction permission required.', 403);
  const { id } = await params;
  const client = await db().connect();
  try {
    const body = asRecord(await jsonBodyLimited(request));
    const reason = requiredText(body.reason, 'Reversal reason', 500, 5);
    await client.query('BEGIN');
    const transfer = await client.query('SELECT id,status,from_account_id,to_account_id FROM dinex_cashbook_transfers WHERE id=$1 FOR UPDATE', [id]);
    if (!transfer.rows[0]) { await client.query('ROLLBACK'); return jsonError('Transfer not found.', 404); }
    if (transfer.rows[0].status === 'reversed') { await client.query('ROLLBACK'); return jsonError('Transfer is already reversed.', 409); }
    await client.query('INSERT INTO dinex_cashbook_transfer_reversals(transfer_id,actor_user_id,reason) VALUES($1,$2,$3)', [id, actor.id, reason]);
    await client.query("UPDATE dinex_cashbook_transfers SET status='reversed' WHERE id=$1", [id]);
    await client.query("INSERT INTO dinex_cashbook_transfer_events(transfer_id,actor_user_id,action,reason) VALUES($1,$2,'reversed',$3)", [id, actor.id, reason]);
    await client.query('COMMIT');
    return jsonOk({ reversed: true, retainedForAudit: true });
  } catch (error) {
    await client.query('ROLLBACK');
    if (error instanceof Error && error.message === 'PAYLOAD_TOO_LARGE') return jsonError('Request body exceeds the 1 MB limit.', 413);
    if ((error as { code?: string }).code === '23505') return jsonError('Transfer is already reversed.', 409);
    const message = error instanceof Error ? error.message : '';
    if (/required|between|characters|JSON/i.test(message)) return jsonError(message, 400);
    console.error('Cashbook transfer reversal failed:', error);
    return jsonError('Could not reverse transfer.', 500);
  } finally { client.release(); }
}
