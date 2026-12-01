import { currentUser, db, sameOrigin } from '@/lib/server/auth';
import { hasPermission } from '@/lib/server/permissions';
import { asRecord, jsonBodyLimited, requiredText } from '@/lib/server/operations';
import { jsonError, jsonOk } from '@/lib/server/http';
import { hasCurrentPermission } from '@/lib/server/catering';

type Context = { params: Promise<{ id: string; quoteId: string }> };

export async function PATCH(request: Request, { params }: Context) {
  if (!sameOrigin(request)) return jsonError('Invalid request origin.', 403);
  const actor = await currentUser().catch(() => null);
  if (!actor || !hasPermission(actor, 'catering.update')) return jsonError('Catering quote decision permission required.', 403);
  const { id, quoteId } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id) || !/^[0-9a-f-]{36}$/i.test(quoteId)) return jsonError('Catering quote not found.', 404);
  const client = await db().connect();
  try {
    const body = asRecord(await jsonBodyLimited(request));
    const decision = body.decision;
    if (!['accepted', 'rejected', 'withdrawn'].includes(String(decision))) return jsonError('Choose accepted, rejected or withdrawn.', 400);
    const reason = requiredText(body.reason, 'Decision reason', 500, 5);
    await client.query('BEGIN');
    if (!(await hasCurrentPermission(client, actor, 'catering.update'))) { await client.query('ROLLBACK'); return jsonError('Catering quote permission is no longer active.', 403); }
    const booking = await client.query('SELECT id,status FROM dinex_catering_bookings WHERE id=$1 FOR UPDATE', [id]);
    if (!booking.rows[0]) { await client.query('ROLLBACK'); return jsonError('Catering booking not found.', 404); }
    const quote = await client.query('SELECT id,revision,status,valid_until FROM dinex_catering_quotes WHERE id=$1 AND booking_id=$2 FOR UPDATE', [quoteId, id]);
    if (!quote.rows[0]) { await client.query('ROLLBACK'); return jsonError('Catering quote not found.', 404); }
    if (quote.rows[0].status !== 'offered') { await client.query('ROLLBACK'); return jsonError('Only an offered quote can receive a decision.', 409); }
    const expiry = await client.query('SELECT current_date > $1::date AS expired', [quote.rows[0].valid_until]);
    if (expiry.rows[0]?.expired) {
      await client.query("UPDATE dinex_catering_quotes SET status='expired',decided_by=$2,decision_reason='Quote validity elapsed before client decision.',decided_at=now() WHERE id=$1", [quoteId, actor.id]);
      await client.query(`INSERT INTO dinex_catering_financial_events(booking_id,entity_type,entity_id,actor_user_id,action,reason,changes) VALUES($1,'quote',$2,$3,'expired','Quote expired before the client decision was recorded.',$4::jsonb)`, [id,quoteId,actor.id,JSON.stringify({validUntil:quote.rows[0].valid_until})]);
      await client.query('COMMIT');
      return jsonError('This quote has expired and cannot be accepted. Issue a new revision.', 409);
    }
    if (['cancelled', 'completed'].includes(booking.rows[0].status)) { await client.query('ROLLBACK'); return jsonError('A cancelled or completed booking cannot accept a quote decision.', 409); }
    if (decision === 'accepted') {
      const competing = await client.query("SELECT 1 FROM dinex_catering_quotes WHERE booking_id=$1 AND status='accepted'", [id]);
      if (competing.rowCount) { await client.query('ROLLBACK'); return jsonError('Another quote revision has already been accepted.', 409); }
      await client.query(`INSERT INTO dinex_catering_fulfillments(booking_id,quote_line_id,planned_quantity)
        SELECT $1,id,quantity FROM dinex_catering_quote_lines WHERE quote_id=$2`, [id, quoteId]);
      if (booking.rows[0].status === 'requested') {
        await client.query("UPDATE dinex_catering_bookings SET status='confirmed',updated_by=$2,updated_at=now() WHERE id=$1", [id, actor.id]);
        await client.query(`INSERT INTO dinex_catering_booking_events(booking_id,actor_user_id,action,reason,changes) VALUES($1,$2,'confirmed',$3,$4::jsonb)`, [id, actor.id, reason, JSON.stringify({ source: 'accepted_quote', quoteId, revision: quote.rows[0].revision })]);
      }
    }
    await client.query('UPDATE dinex_catering_quotes SET status=$2,decided_by=$3,decision_reason=$4,decided_at=now() WHERE id=$1', [quoteId, decision, actor.id, reason]);
    await client.query(`INSERT INTO dinex_catering_financial_events(booking_id,entity_type,entity_id,actor_user_id,action,reason,changes) VALUES($1,'quote',$2,$3,$4,$5,$6::jsonb)`, [id, quoteId, actor.id, decision, reason, JSON.stringify({ revision: quote.rows[0].revision })]);
    await client.query('COMMIT');
    return jsonOk({ quoteId, status: decision, bookingStatus: decision === 'accepted' && booking.rows[0].status === 'requested' ? 'confirmed' : booking.rows[0].status });
  } catch (error) {
    await client.query('ROLLBACK');
    if (error instanceof Error && error.message === 'PAYLOAD_TOO_LARGE') return jsonError('Request body exceeds the 1 MB limit.', 413);
    const message = error instanceof Error ? error.message : '';
    if (/required|between|characters|JSON/i.test(message)) return jsonError(message, 400);
    console.error('Catering quote decision failed:', error);
    return jsonError('Could not record the catering quote decision.', 500);
  } finally { client.release(); }
}
