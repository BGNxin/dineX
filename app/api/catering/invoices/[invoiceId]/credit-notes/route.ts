import { currentUser, db, sameOrigin } from '@/lib/server/auth';
import { hasPermission } from '@/lib/server/permissions';
import { asRecord, idempotencyKey, jsonBodyLimited, requiredText, stableHash } from '@/lib/server/operations';
import { jsonError, jsonOk } from '@/lib/server/http';
import { amountPaise, hasCurrentPermission, moneyString, uuidPattern } from '@/lib/server/catering';

type Context = { params: Promise<{ invoiceId: string }> };

export async function POST(request: Request, { params }: Context) {
  if (!sameOrigin(request)) return jsonError('Invalid request origin.', 403);
  const actor = await currentUser().catch(() => null);
  if (!actor || !hasPermission(actor, 'billing.credit_note')) return jsonError('Owner-authorized credit note permission required.', 403);
  const { invoiceId } = await params;
  if (!uuidPattern.test(invoiceId)) return jsonError('Catering invoice not found.', 404);
  const client = await db().connect();
  try {
    const body = asRecord(await jsonBodyLimited(request));
    const amount = amountPaise(body.amount, 'Credit note amount');
    const reason = requiredText(body.reason, 'Credit note reason', 500, 5);
    const key = idempotencyKey(body.idempotencyKey);
    const requestHash = stableHash({ invoiceId, amount: amount.toString(), reason });
    await client.query('BEGIN');
    if (!(await hasCurrentPermission(client, actor, 'billing.credit_note'))) { await client.query('ROLLBACK'); return jsonError('Credit note permission is no longer active.', 403); }
    const invoice = await client.query('SELECT id,booking_id,total FROM dinex_catering_invoices WHERE id=$1 FOR UPDATE', [invoiceId]);
    if (!invoice.rows[0]) { await client.query('ROLLBACK'); return jsonError('Catering invoice not found.', 404); }
    const duplicate = await client.query('SELECT id,request_hash FROM dinex_catering_credit_notes WHERE idempotency_key=$1 FOR UPDATE', [key]);
    if (duplicate.rows[0]) {
      if (duplicate.rows[0].request_hash !== requestHash) { await client.query('ROLLBACK'); return jsonError('This credit note key was used for different details.', 409); }
      await client.query('COMMIT');
      return jsonOk({ creditNoteId: duplicate.rows[0].id, duplicate: true });
    }
    const current = await client.query(`SELECT GREATEST(i.total-COALESCE(c.amount,0)-COALESCE(a.amount,0),0)::text AS outstanding
      FROM dinex_catering_invoices i
      LEFT JOIN LATERAL(SELECT sum(amount) AS amount FROM dinex_catering_credit_notes WHERE invoice_id=i.id) c ON true
      LEFT JOIN LATERAL(SELECT sum(x.amount) AS amount FROM dinex_catering_payment_allocations x JOIN dinex_catering_payments p ON p.id=x.payment_id WHERE x.invoice_id=i.id AND p.status='posted') a ON true
      WHERE i.id=$1`, [invoiceId]);
    if (amount > amountPaise(current.rows[0].outstanding, 'Invoice outstanding', true)) throw new Error('Credit note cannot exceed the remaining invoice balance. Reverse excess collections before correcting an invoice.');
    const saved = await client.query(`INSERT INTO dinex_catering_credit_notes(invoice_id,amount,reason,idempotency_key,request_hash,created_by)
      VALUES($1,$2,$3,$4,$5,$6) RETURNING id,credit_note_number`, [invoiceId, moneyString(amount), reason, key, requestHash, actor.id]);
    await client.query(`INSERT INTO dinex_catering_financial_events(booking_id,entity_type,entity_id,actor_user_id,action,reason,changes) VALUES($1,'credit_note',$2,$3,'issued',$4,$5::jsonb)`, [invoice.rows[0].booking_id, saved.rows[0].id, actor.id, reason, JSON.stringify({ invoiceId, amount: moneyString(amount), creditNoteNumber: saved.rows[0].credit_note_number })]);
    await client.query('COMMIT');
    return jsonOk({ creditNote: { id: saved.rows[0].id, reference: `CAT-CN-${String(saved.rows[0].credit_note_number).padStart(6, '0')}`, amount: moneyString(amount), reason }, duplicate: false }, 201);
  } catch (error) {
    await client.query('ROLLBACK');
    if (error instanceof Error && error.message === 'PAYLOAD_TOO_LARGE') return jsonError('Request body exceeds the 1 MB limit.', 413);
    const message = error instanceof Error ? error.message : '';
    if (/required|between|characters|valid|greater|JSON|key/i.test(message)) return jsonError(message, 400);
    if (/exceed|invoice|balance|different details/i.test(message)) return jsonError(message, 409);
    if ((error as { code?: string }).code === '23505') return jsonError('This credit note request was already recorded.', 409);
    console.error('Catering credit note failed:', error);
    return jsonError('Could not issue catering credit note.', 500);
  } finally { client.release(); }
}
