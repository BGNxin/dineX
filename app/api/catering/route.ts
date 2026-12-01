import { currentUser, db, sameOrigin } from '@/lib/server/auth';
import { hasPermission } from '@/lib/server/permissions';
import { asRecord, idempotencyKey, jsonBodyLimited, offsetFrom, optionalText, pageResult, requiredText, stableHash, validDate } from '@/lib/server/operations';
import { jsonError, jsonOk } from '@/lib/server/http';

const selectBooking = `SELECT id, 'CAT-'||booking_number::text AS reference,
  party_name AS "partyName",contact_name AS "contactName",phone,email,event_date::text AS "eventDate",
  meal_slot AS "mealSlot",COALESCE((SELECT array_agg(s.meal_slot ORDER BY array_position(ARRAY['tea','breakfast','lunch','eveningTea','dinner'],s.meal_slot)) FROM dinex_catering_booking_slots s WHERE s.booking_id=dinex_catering_bookings.id),ARRAY[meal_slot]) AS "mealSlots",
  guest_count AS "guestCount",menu_notes AS "menuNotes",venue_address AS "venueAddress",venue_state_code AS "venueStateCode",recipient_gstin AS "recipientGstin",recipient_state_code AS "recipientStateCode",status,
  created_at AS "createdAt",updated_at AS "updatedAt"
  FROM dinex_catering_bookings`;
const slots = ['tea','breakfast','lunch','eveningTea','dinner'];

function input(body: Record<string, unknown>) {
  const mealSlots = body.mealSlots === undefined ? [body.mealSlot] : body.mealSlots;
  if (!Array.isArray(mealSlots) || mealSlots.length < 1 || mealSlots.length > slots.length || mealSlots.some((slot) => typeof slot !== 'string' || !slots.includes(slot)) || new Set(mealSlots).size !== mealSlots.length) throw new Error('Choose one or more valid meal slots without duplicates.');
  const guestCount = Number(body.guestCount);
  if (!Number.isSafeInteger(guestCount) || guestCount < 1 || guestCount > 100000) throw new Error('Guest count must be a whole number from 1 to 100000.');
  const email = optionalText(body.email, 'Email', 254);
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error('Enter a valid email address.');
  const venueStateCode = optionalText(body.venueStateCode, 'Event venue state code', 2) || null;
  if (venueStateCode && !/^\d{2}$/.test(venueStateCode)) throw new Error('Event venue state code must contain two digits.');
  const recipientGstin = optionalText(body.recipientGstin, 'Recipient GSTIN', 15).toUpperCase();
  const recipientStateCode = optionalText(body.recipientStateCode, 'Recipient state code', 2) || null;
  if (recipientStateCode && !/^\d{2}$/.test(recipientStateCode)) throw new Error('Recipient state code must contain two digits.');
  if (recipientGstin && (!/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(recipientGstin) || recipientGstin.slice(0,2) !== recipientStateCode)) throw new Error('Recipient GSTIN must be valid and match the recipient state code.');
  return {
    partyName: requiredText(body.partyName, 'Party or organization name', 160, 2),
    contactName: requiredText(body.contactName, 'Contact name', 120, 2),
    phone: requiredText(body.phone, 'Phone', 40, 5), email,
    eventDate: validDate(body.eventDate, 'Event date'), mealSlot: mealSlots[0], mealSlots,
    guestCount, menuNotes: typeof body.menuNotes === 'undefined' ? '' : requiredText(body.menuNotes, 'Menu notes', 2000, 0),
    venueAddress: optionalText(body.venueAddress, 'Event venue address', 500),
    venueStateCode,
    recipientGstin,
    recipientStateCode,
  };
}

export async function GET(request: Request) {
  const actor = await currentUser().catch(() => null);
  if (!actor || !hasPermission(actor, 'catering.view')) return jsonError('Catering booking access required.', 403);
  const url = new URL(request.url); const offset = offsetFrom(url.searchParams.get('offset'));
  const values: unknown[] = []; const clauses: string[] = [];
  const status = url.searchParams.get('status'); const query = (url.searchParams.get('q') || '').trim().slice(0, 100);
  if (status) { if (!['requested','confirmed','cancelled','completed'].includes(status)) return jsonError('Choose a valid booking status.',400); values.push(status); clauses.push(`status=$${values.length}`); }
  if (query) { values.push(`%${query.replace(/[\\%_]/g,'\\$&')}%`); clauses.push(`(party_name ILIKE $${values.length} ESCAPE '\\' OR contact_name ILIKE $${values.length} ESCAPE '\\' OR phone ILIKE $${values.length} ESCAPE '\\')`); }
  values.push(51, offset);
  try {
    const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
    const { rows } = await db().query(`${selectBooking} ${where} ORDER BY event_date DESC,booking_number DESC LIMIT $${values.length-1} OFFSET $${values.length}`,values);
    const result = pageResult(rows,offset);
    return jsonOk({ bookings: result.rows,hasMore:result.hasMore,nextOffset:result.nextOffset });
  } catch (error) { console.error('Catering booking list failed:',error); return jsonError('Could not load catering bookings.',503); }
}

export async function POST(request: Request) {
  if (!sameOrigin(request)) return jsonError('Invalid request origin.',403);
  const actor = await currentUser().catch(() => null);
  if (!actor || !hasPermission(actor,'catering.create')) return jsonError('Catering booking creation permission required.',403);
  const client = await db().connect();
  try {
    const body = asRecord(await jsonBodyLimited(request)); const data = input(body);
    const key = idempotencyKey(body.idempotencyKey); const hash = stableHash(data);
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))',[key]);
    const auth = await client.query('SELECT active,deleted_at,role,permissions,auth_version FROM dinex_users WHERE id=$1 FOR SHARE',[actor.id]);
    if (!auth.rows[0]?.active || auth.rows[0].deleted_at || auth.rows[0].auth_version!==actor.authVersion || !hasPermission({ ...actor, role: auth.rows[0].role, permissions: auth.rows[0].permissions },'catering.create')) { await client.query('ROLLBACK'); return jsonError('Catering booking permission is no longer active.',403); }
    const existing = await client.query(`SELECT b.id,b.request_hash FROM dinex_catering_bookings b WHERE b.idempotency_key=$1`,[key]);
    if (existing.rows[0]) { if (existing.rows[0].request_hash!==hash) { await client.query('ROLLBACK'); return jsonError('Idempotency key was already used for another booking.',409); } const record=await client.query(`${selectBooking} WHERE id=$1`,[existing.rows[0].id]); await client.query('COMMIT'); return jsonOk({booking:record.rows[0]},200); }
    const inserted = await client.query(`INSERT INTO dinex_catering_bookings(party_name,contact_name,phone,email,event_date,meal_slot,guest_count,menu_notes,venue_address,venue_state_code,recipient_gstin,recipient_state_code,idempotency_key,request_hash,created_by,updated_by)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$15) RETURNING id`,[data.partyName,data.contactName,data.phone,data.email,data.eventDate,data.mealSlot,data.guestCount,data.menuNotes,data.venueAddress,data.venueStateCode,data.recipientGstin,data.recipientStateCode,key,hash,actor.id]);
    const id=inserted.rows[0].id;
    for (const mealSlot of data.mealSlots) await client.query('INSERT INTO dinex_catering_booking_slots(booking_id,meal_slot) VALUES($1,$2)',[id,mealSlot]);
    await client.query(`INSERT INTO dinex_catering_booking_events(booking_id,actor_user_id,action,reason,changes) VALUES($1,$2,'created','Catering booking recorded.',$3::jsonb)`,[id,actor.id,JSON.stringify({after:data})]);
    const result=await client.query(`${selectBooking} WHERE id=$1`,[id]);
    await client.query('COMMIT'); return jsonOk({booking:result.rows[0]},201);
  } catch (error) {
    await client.query('ROLLBACK');
    if (error instanceof Error && error.message==='PAYLOAD_TOO_LARGE') return jsonError('Request body exceeds the 1 MB limit.',413);
    const message=error instanceof Error?error.message:''; if (/required|between|characters|valid|calendar|whole number|JSON|email|slot|Idempotency/i.test(message)) return jsonError(message,400);
    if ((error as {code?:string})?.code==='23505') return jsonError('This booking request was already recorded.',409);
    console.error('Catering booking create failed:',error); return jsonError('Could not create catering booking.',500);
  } finally { client.release(); }
}
