import { db, currentUser, sameOrigin } from '@/lib/server/auth';
import { hasPermission } from '@/lib/server/permissions';
import { asRecord, jsonBodyLimited, requiredText } from '@/lib/server/operations';
import { jsonError, jsonOk } from '@/lib/server/http';

type Context = { params: Promise<{ id: string }> };

export async function POST(request: Request, { params }: Context) {
  if (!sameOrigin(request)) return jsonError('Invalid request origin.', 403);
  const actor = await currentUser().catch(() => null);
  if (!actor || !hasPermission(actor, 'payments.reverse')) return jsonError('Supplier payment reversal permission required.', 403);
  const { id } = await params;
  const client = await db().connect();
  try {
    const body = asRecord(await jsonBodyLimited(request));
    const reason = requiredText(body.reason, 'Reversal reason', 500, 5);
    await client.query('BEGIN');
    const payment = await client.query('SELECT id,status FROM dinex_supplier_payments WHERE id=$1 FOR UPDATE', [id]);
    if (!payment.rows[0]) { await client.query('ROLLBACK'); return jsonError('Supplier payment not found.', 404); }
    if (payment.rows[0].status === 'reversed') { await client.query('ROLLBACK'); return jsonError('Supplier payment is already reversed.', 409); }
    await client.query(`SELECT p.id FROM dinex_supplier_purchases p JOIN dinex_supplier_payment_allocations a ON a.purchase_id=p.id WHERE a.payment_id=$1 ORDER BY p.id FOR UPDATE OF p`, [id]);
    await client.query('INSERT INTO dinex_supplier_payment_reversals(payment_id,actor_user_id,reason) VALUES($1,$2,$3)', [id,actor.id,reason]);
    await client.query(`UPDATE dinex_supplier_payments SET status='reversed' WHERE id=$1`, [id]);
    await client.query('COMMIT');
    return jsonOk({ reversed: true, allocationsRemainForHistory: true });
  } catch (error) {
    await client.query('ROLLBACK');
    if (error instanceof Error && error.message === 'PAYLOAD_TOO_LARGE') return jsonError('Request body exceeds the 1 MB limit.', 413);
    if ((error as { code?: string })?.code === '23505') return jsonError('Supplier payment is already reversed.', 409);
    const message = error instanceof Error ? error.message : '';
    if (/required|between|characters|JSON/i.test(message)) return jsonError(message, 400);
    console.error('Supplier payment reversal failed:', error);
    return jsonError('Could not reverse supplier payment.', 500);
  } finally { client.release(); }
}
