import { currentUser, db } from '@/lib/server/auth';
import { hasPermission } from '@/lib/server/permissions';
import { offsetFrom, pageResult, validDate } from '@/lib/server/operations';
import { jsonError, jsonOk } from '@/lib/server/http';

export async function GET(request: Request) {
  const actor = await currentUser().catch(() => null);
  if (!actor || !hasPermission(actor, 'kitchen.view')) return jsonError('Kitchen access required.', 403);
  const params = new URL(request.url).searchParams;
  const offset = offsetFrom(params.get('offset'));
  const query = params.get('q')?.trim().slice(0, 100) ?? '';
  const date = params.get('eventDate');
  let eventDate: string | null = null;
  if (date) { try { eventDate = validDate(date, 'Event date'); } catch (error) { return jsonError(error instanceof Error ? error.message : 'Invalid event date.', 400); } }
  const status = params.get('stage') ?? 'open';
  if (!['open', 'completed', 'all'].includes(status)) return jsonError('Choose open, completed or all catering kitchen work.', 400);
  const clauses = ["b.status='confirmed'", "q.status='accepted'"];
  const values: unknown[] = [];
  if (eventDate) { values.push(eventDate); clauses.push(`b.event_date=$${values.length}`); }
  if (query) { values.push(`%${query.replace(/[\\%_]/g, '\\$&')}%`); clauses.push(`(b.party_name ILIKE $${values.length} ESCAPE '\\' OR l.item_name ILIKE $${values.length} ESCAPE '\\')`); }
  if (status === 'open') clauses.push('(f.accepted_quantity IS NULL OR f.accepted_quantity<f.planned_quantity)');
  if (status === 'completed') clauses.push('f.accepted_quantity=f.planned_quantity');
  values.push(51, offset);
  try {
    const pool = db();
    const selected = await pool.query(`SELECT f.id AS "fulfillmentId",b.id AS "bookingId",'CAT-'||b.booking_number::text AS "bookingReference",b.party_name AS "partyName",b.event_date::text AS "eventDate",b.status AS "bookingStatus",q.revision AS "quoteRevision",l.id AS "quoteLineId",l.meal_slot AS "mealSlot",l.item_name AS "itemName",l.local_name AS "localName",f.planned_quantity AS "plannedQuantity",f.prepared_quantity AS "preparedQuantity",f.dispatched_quantity AS "dispatchedQuantity",f.accepted_quantity AS "acceptedQuantity",f.updated_at AS "updatedAt",u.display_name AS "updatedByName"
      FROM dinex_catering_fulfillments f JOIN dinex_catering_bookings b ON b.id=f.booking_id JOIN dinex_catering_quote_lines l ON l.id=f.quote_line_id JOIN dinex_catering_quotes q ON q.id=l.quote_id LEFT JOIN dinex_users u ON u.id=f.updated_by
      WHERE ${clauses.join(' AND ')} ORDER BY b.event_date,b.booking_number,l.meal_slot,l.line_number LIMIT $${values.length - 1} OFFSET $${values.length}`, values);
    const page = pageResult(selected.rows, offset);
    const fulfillmentIds = page.rows.map((row) => row.fulfillmentId);
    const history = fulfillmentIds.length ? await pool.query(`SELECT e.fulfillment_id AS "fulfillmentId",e.action,e.reason,e.before_values AS "beforeValues",e.after_values AS "afterValues",e.created_at AS "createdAt",u.display_name AS "actorName"
      FROM dinex_catering_fulfillment_events e LEFT JOIN dinex_users u ON u.id=e.actor_user_id WHERE e.fulfillment_id=ANY($1::uuid[]) ORDER BY e.created_at DESC,e.id DESC`, [fulfillmentIds]) : { rows: [] };
    const events = new Map<string, unknown[]>();
    for (const event of history.rows) events.set(event.fulfillmentId, [...(events.get(event.fulfillmentId) ?? []), event]);
    const assignmentRows = fulfillmentIds.length ? await pool.query(`SELECT a.fulfillment_id AS "fulfillmentId",a.id AS "assignmentId",a.centre_id AS "centreId",c.name AS "centreName",a.planned_quantity AS "plannedQuantity",a.prepared_quantity AS "preparedQuantity",a.dispatched_quantity AS "dispatchedQuantity",a.accepted_quantity AS "acceptedQuantity"
      FROM dinex_catering_fulfillment_assignments a JOIN dinex_kitchen_centres c ON c.id=a.centre_id WHERE a.fulfillment_id=ANY($1::uuid[]) AND a.active ORDER BY c.name`, [fulfillmentIds]) : { rows: [] };
    const assignments = new Map<string, unknown[]>();
    for (const assignment of assignmentRows.rows) assignments.set(assignment.fulfillmentId, [...(assignments.get(assignment.fulfillmentId) ?? []), assignment]);
    const activeCentres = await pool.query('SELECT id,name FROM dinex_kitchen_centres WHERE active ORDER BY name');
    return jsonOk({ items: page.rows.map((row) => ({ ...row, history: events.get(row.fulfillmentId) ?? [], assignments: assignments.get(row.fulfillmentId) ?? [] })), centres: activeCentres.rows, hasMore: page.hasMore, nextOffset: page.nextOffset });
  } catch (error) {
    console.error('Catering kitchen queue failed:', error);
    return jsonError('Could not load catering kitchen work.', 503);
  }
}
