import { db, currentUser, sameOrigin } from '@/lib/server/auth';
import { hasPermission } from '@/lib/server/permissions';
import { asRecord, jsonBodyLimited, requiredText } from '@/lib/server/operations';
import { jsonError, jsonOk } from '@/lib/server/http';

type Context = { params: Promise<{ id: string }> };

export async function POST(request: Request, { params }: Context) {
  if (!sameOrigin(request)) return jsonError('Invalid request origin.', 403);
  const actor = await currentUser().catch(() => null);
  if (!actor || !hasPermission(actor, 'purchases.update')) return jsonError('Purchase correction permission required.', 403);
  const { id } = await params;
  const client = await db().connect();
  try {
    const body = asRecord(await jsonBodyLimited(request));
    const reason = requiredText(body.reason, 'Reversal reason', 500, 5);
    await client.query('BEGIN');
    const purchase = await client.query('SELECT id,status FROM dinex_supplier_purchases WHERE id=$1 FOR UPDATE', [id]);
    if (!purchase.rows[0]) { await client.query('ROLLBACK'); return jsonError('Purchase not found.', 404); }
    if (purchase.rows[0].status === 'reversed') { await client.query('ROLLBACK'); return jsonError('Purchase is already reversed.', 409); }
    const activeAllocations = await client.query(`SELECT COALESCE(sum(a.amount),0)::float8 AS amount FROM dinex_supplier_payment_allocations a
      JOIN dinex_supplier_payments p ON p.id=a.payment_id AND p.status='posted' WHERE a.purchase_id=$1`, [id]);
    if (Number(activeAllocations.rows[0].amount) > 0) { await client.query('ROLLBACK'); return jsonError('Reverse allocated supplier payments before reversing this purchase.', 409); }
    await client.query('INSERT INTO dinex_supplier_purchase_reversals(purchase_id,actor_user_id,reason) VALUES($1,$2,$3)', [id,actor.id,reason]);
    await client.query(`UPDATE dinex_supplier_purchases SET status='reversed' WHERE id=$1`, [id]);
    await client.query(`INSERT INTO dinex_supplier_purchase_events(purchase_id,actor_user_id,action,reason) VALUES($1,$2,'reversed',$3)`, [id,actor.id,reason]);
    await client.query('COMMIT');
    return jsonOk({ reversed: true, retainedForAudit: true });
  } catch (error) {
    await client.query('ROLLBACK');
    if (error instanceof Error && error.message === 'PAYLOAD_TOO_LARGE') return jsonError('Request body exceeds the 1 MB limit.', 413);
    if ((error as { code?: string })?.code === '23505') return jsonError('Purchase is already reversed.', 409);
    const message = error instanceof Error ? error.message : '';
    if (/required|between|characters|JSON/i.test(message)) return jsonError(message, 400);
    console.error('Purchase reversal failed:', error);
    return jsonError('Could not reverse purchase.', 500);
  } finally { client.release(); }
}
