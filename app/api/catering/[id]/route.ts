import { currentUser, db, sameOrigin } from '@/lib/server/auth';
import { hasPermission } from '@/lib/server/permissions';
import { asRecord, idempotencyKey, jsonBodyLimited, optionalText, requiredText, stableHash, validDate } from '@/lib/server/operations';
import { jsonError, jsonOk } from '@/lib/server/http';

type Context={params:Promise<{id:string}>};
const selectBooking=`SELECT id,'CAT-'||booking_number::text AS reference,party_name AS "partyName",contact_name AS "contactName",phone,email,event_date::text AS "eventDate",meal_slot AS "mealSlot",COALESCE((SELECT array_agg(s.meal_slot ORDER BY array_position(ARRAY['tea','breakfast','lunch','eveningTea','dinner'],s.meal_slot)) FROM dinex_catering_booking_slots s WHERE s.booking_id=dinex_catering_bookings.id),ARRAY[meal_slot]) AS "mealSlots",guest_count AS "guestCount",menu_notes AS "menuNotes",venue_address AS "venueAddress",venue_state_code AS "venueStateCode",recipient_gstin AS "recipientGstin",recipient_state_code AS "recipientStateCode",status,created_at AS "createdAt",updated_at AS "updatedAt" FROM dinex_catering_bookings`;

export async function GET(_request:Request,{params}:Context){
  const actor=await currentUser().catch(()=>null); if(!actor||!hasPermission(actor,'catering.view'))return jsonError('Catering booking access required.',403);
  const {id}=await params;if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id))return jsonError('Catering booking not found.',404);
  try{const database=db();const record=await database.query(`${selectBooking} WHERE id=$1`,[id]);if(!record.rows[0])return jsonError('Catering booking not found.',404);const history=await database.query(`SELECT e.action,e.reason,e.changes,e.created_at AS "createdAt",u.display_name AS "actorName" FROM dinex_catering_booking_events e LEFT JOIN dinex_users u ON u.id=e.actor_user_id WHERE e.booking_id=$1 ORDER BY e.created_at DESC,e.id DESC`,[id]);return jsonOk({booking:record.rows[0],history:history.rows});}
  catch(error){console.error('Catering booking detail failed:',error);return jsonError('Could not load catering booking.',503);}
}

export async function PATCH(request:Request,{params}:Context){
  if(!sameOrigin(request))return jsonError('Invalid request origin.',403);
  const actor=await currentUser().catch(()=>null);if(!actor)return jsonError('Catering booking access required.',403);
  const {id}=await params;if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id))return jsonError('Catering booking not found.',404);const client=await db().connect();
  try{
    const body=asRecord(await jsonBodyLimited(request));const reason=requiredText(body.reason,'Reason',500,5);
    await client.query('BEGIN');
    const persistedActor=await client.query('SELECT active,deleted_at,role,permissions,auth_version FROM dinex_users WHERE id=$1 FOR SHARE',[actor.id]);
    if(!persistedActor.rows[0]?.active||persistedActor.rows[0].deleted_at||persistedActor.rows[0].auth_version!==actor.authVersion){await client.query('ROLLBACK');return jsonError('Catering booking permission is no longer active.',403);}
    const booking=await client.query(`SELECT * FROM dinex_catering_bookings WHERE id=$1 FOR UPDATE`,[id]);
    if(!booking.rows[0]){await client.query('ROLLBACK');return jsonError('Catering booking not found.',404);}
    const before=booking.rows[0];
    const persistedSlots=(await client.query(`SELECT meal_slot FROM dinex_catering_booking_slots WHERE booking_id=$1 ORDER BY array_position(ARRAY['tea','breakfast','lunch','eveningTea','dinner'],meal_slot)`,[id])).rows.map((row)=>row.meal_slot as string);
    if(before.status==='cancelled'||before.status==='completed'){await client.query('ROLLBACK');return jsonError('Cancelled or completed bookings cannot be changed.',409);}
    const status=body.status;
    if(status!==undefined){
      if(!['confirmed','completed','cancelled'].includes(String(status))){await client.query('ROLLBACK');return jsonError('Choose confirmed, completed or cancelled.',400);}
      const permission=status==='cancelled'?'catering.cancel':'catering.update';
      if(!hasPermission({...actor,role:persistedActor.rows[0].role,permissions:persistedActor.rows[0].permissions},permission)){await client.query('ROLLBACK');return jsonError(`Permission ${permission} required.`,403);}
      if(status==='confirmed'&&before.status!=='requested'){await client.query('ROLLBACK');return jsonError('Only requested bookings can be confirmed.',409);}
      if(status==='completed'&&before.status!=='confirmed'){await client.query('ROLLBACK');return jsonError('Only confirmed bookings can be completed.',409);}
      if(status==='cancelled'&&!['requested','confirmed'].includes(before.status)){await client.query('ROLLBACK');return jsonError('Only requested or confirmed bookings can be cancelled.',409);}
      if(status==='cancelled'){
        const protectedRecords=await client.query(`SELECT
          EXISTS(SELECT 1 FROM dinex_catering_invoices WHERE booking_id=$1) AS has_invoice,
          EXISTS(SELECT 1 FROM dinex_catering_fulfillments WHERE booking_id=$1 AND (prepared_quantity IS NOT NULL OR dispatched_quantity IS NOT NULL OR accepted_quantity IS NOT NULL)) AS has_kitchen_work`,[id]);
        const records=protectedRecords.rows[0];
        if(records.has_invoice||records.has_kitchen_work){await client.query('ROLLBACK');return jsonError('This booking has an issued invoice or recorded kitchen activity. Issue any credit note/refund and complete operational corrections before cancelling.',409);}
        const acceptedQuote=await client.query(`SELECT id,cancellation_terms,cancellation_fee_amount::text AS fee,cancellation_fee_tax_amount::text AS tax FROM dinex_catering_quotes WHERE booking_id=$1 AND status='accepted' FOR UPDATE`,[id]);
        const cancellationKey=idempotencyKey(body.idempotencyKey);
        const terms=acceptedQuote.rows[0]?.cancellation_terms||'No accepted quote; no cancellation charge was agreed.';
        const fee=acceptedQuote.rows[0]?.fee||'0.00';
        const tax=acceptedQuote.rows[0]?.tax||'0.00';
        const cancellation=await client.query(`INSERT INTO dinex_catering_cancellations(booking_id,quote_id,charge_amount,tax_amount,cancellation_terms,reason,actor_user_id,idempotency_key,request_hash)
          VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`,[id,acceptedQuote.rows[0]?.id??null,fee,tax,terms,reason,actor.id,cancellationKey,stableHash({bookingId:id,quoteId:acceptedQuote.rows[0]?.id??null,reason,fee,tax})]);
        await client.query(`INSERT INTO dinex_catering_financial_events(booking_id,entity_type,entity_id,actor_user_id,action,reason,changes) VALUES($1,'cancellation',$2,$3,'cancelled',$4,$5::jsonb)`,[id,cancellation.rows[0].id,actor.id,reason,JSON.stringify({quoteId:acceptedQuote.rows[0]?.id??null,chargeAmount:fee,taxAmount:tax,terms})]);
      }
      if(status==='completed'){
        const pending=await client.query(`SELECT EXISTS(SELECT 1 FROM dinex_catering_quotes q JOIN dinex_catering_quote_lines l ON l.quote_id=q.id JOIN dinex_catering_fulfillments f ON f.quote_line_id=l.id WHERE q.booking_id=$1 AND q.status='accepted' AND f.accepted_quantity IS NULL) AS has_unrecorded_fulfillment`,[id]);
        if(pending.rows[0].has_unrecorded_fulfillment){await client.query('ROLLBACK');return jsonError('Record accepted quantities for every accepted quote line before completing the booking.',409);}
      }
    }else if(!hasPermission({...actor,role:persistedActor.rows[0].role,permissions:persistedActor.rows[0].permissions},'catering.update')){await client.query('ROLLBACK');return jsonError('Catering booking update permission required.',403);}
    let after={...before};
    let afterSlots=[...persistedSlots];
    if(status!==undefined)after.status=status;
    else{
      after.party_name=body.partyName===undefined?before.party_name:requiredText(body.partyName,'Party or organization name',160,2);
      after.contact_name=body.contactName===undefined?before.contact_name:requiredText(body.contactName,'Contact name',120,2);
      after.phone=body.phone===undefined?before.phone:requiredText(body.phone,'Phone',40,5);
      after.email=body.email===undefined?before.email:optionalText(body.email,'Email',254);
      if(after.email&&!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(after.email))throw new Error('Enter a valid email address.');
      after.event_date=body.eventDate===undefined?before.event_date:validDate(body.eventDate,'Event date');
      if(body.mealSlots!==undefined||body.mealSlot!==undefined){
        const slots=body.mealSlots===undefined?[body.mealSlot]:body.mealSlots;
        if(!Array.isArray(slots)||slots.length<1||slots.length>5||slots.some((slot)=>typeof slot!=='string'||!['tea','breakfast','lunch','eveningTea','dinner'].includes(slot))||new Set(slots).size!==slots.length)throw new Error('Choose one or more valid meal slots without duplicates.');
        afterSlots=slots as string[];after.meal_slot=afterSlots[0];
      }
      after.guest_count=body.guestCount===undefined?before.guest_count:Number(body.guestCount);
      if(!Number.isSafeInteger(after.guest_count)||after.guest_count<1||after.guest_count>100000)throw new Error('Guest count must be a whole number from 1 to 100000.');
      after.menu_notes=body.menuNotes===undefined?before.menu_notes:optionalText(body.menuNotes,'Menu notes',2000);
      after.venue_address=body.venueAddress===undefined?before.venue_address:optionalText(body.venueAddress,'Event venue address',500);
      after.venue_state_code=body.venueStateCode===undefined?before.venue_state_code:(optionalText(body.venueStateCode,'Event venue state code',2)||null);
      if(after.venue_state_code&&!/^\d{2}$/.test(after.venue_state_code))throw new Error('Event venue state code must contain two digits.');
      after.recipient_gstin=body.recipientGstin===undefined?before.recipient_gstin:optionalText(body.recipientGstin,'Recipient GSTIN',15).toUpperCase();
      after.recipient_state_code=body.recipientStateCode===undefined?before.recipient_state_code:(optionalText(body.recipientStateCode,'Recipient state code',2)||null);
      if(after.recipient_state_code&&!/^\d{2}$/.test(after.recipient_state_code))throw new Error('Recipient state code must contain two digits.');
      if(after.recipient_gstin&&(!/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(after.recipient_gstin)||after.recipient_gstin.slice(0,2)!==after.recipient_state_code))throw new Error('Recipient GSTIN must be valid and match the recipient state code.');
      const dependent=await client.query(`SELECT
        EXISTS(SELECT 1 FROM dinex_catering_quotes WHERE booking_id=$1) AS has_quote,
        EXISTS(SELECT 1 FROM dinex_catering_invoices WHERE booking_id=$1) AS has_invoice,
        EXISTS(SELECT 1 FROM dinex_catering_payments WHERE booking_id=$1) AS has_payment,
        EXISTS(SELECT 1 FROM dinex_catering_fulfillments WHERE booking_id=$1) AS has_fulfillment`,[id]);
      if(Object.values(dependent.rows[0]).some(Boolean)){await client.query('ROLLBACK');return jsonError('Booking details are locked after a quote, invoice, payment or kitchen plan exists. Record a new quote revision or use the relevant correction workflow.',409);}
    }
    const action=status==='cancelled'?'cancelled':status==='confirmed'?'confirmed':status==='completed'?'completed':'updated';
    await client.query(`UPDATE dinex_catering_bookings SET party_name=$2,contact_name=$3,phone=$4,email=$5,event_date=$6,meal_slot=$7,guest_count=$8,menu_notes=$9,status=$10,venue_address=$11,venue_state_code=$12,recipient_gstin=$13,recipient_state_code=$14,updated_by=$15,updated_at=now() WHERE id=$1`,[id,after.party_name,after.contact_name,after.phone,after.email,after.event_date,after.meal_slot,after.guest_count,after.menu_notes,after.status,after.venue_address,after.venue_state_code,after.recipient_gstin,after.recipient_state_code,actor.id]);
    if(status===undefined&&(body.mealSlots!==undefined||body.mealSlot!==undefined)){await client.query('DELETE FROM dinex_catering_booking_slots WHERE booking_id=$1',[id]);for(const mealSlot of afterSlots)await client.query('INSERT INTO dinex_catering_booking_slots(booking_id,meal_slot) VALUES($1,$2)',[id,mealSlot]);}
    await client.query(`INSERT INTO dinex_catering_booking_events(booking_id,actor_user_id,action,reason,changes) VALUES($1,$2,$3,$4,$5::jsonb)`,[id,actor.id,action,reason,JSON.stringify({before:{partyName:before.party_name,contactName:before.contact_name,phone:before.phone,email:before.email,eventDate:before.event_date,mealSlot:before.meal_slot,mealSlots:persistedSlots,guestCount:before.guest_count,menuNotes:before.menu_notes,venueAddress:before.venue_address,venueStateCode:before.venue_state_code,recipientGstin:before.recipient_gstin,recipientStateCode:before.recipient_state_code,status:before.status},after:{partyName:after.party_name,contactName:after.contact_name,phone:after.phone,email:after.email,eventDate:after.event_date,mealSlot:after.meal_slot,mealSlots:afterSlots,guestCount:after.guest_count,menuNotes:after.menu_notes,venueAddress:after.venue_address,venueStateCode:after.venue_state_code,recipientGstin:after.recipient_gstin,recipientStateCode:after.recipient_state_code,status:after.status}})]);
    const result=await client.query(`${selectBooking} WHERE id=$1`,[id]);await client.query('COMMIT');return jsonOk({booking:result.rows[0]});
  }catch(error){await client.query('ROLLBACK');if(error instanceof Error&&error.message==='PAYLOAD_TOO_LARGE')return jsonError('Request body exceeds the 1 MB limit.',413);const message=error instanceof Error?error.message:'';if(/required|between|characters|valid|YYYY|calendar|whole number|slot|JSON|email/i.test(message))return jsonError(message,400);console.error('Catering booking update failed:',error);return jsonError('Could not update catering booking.',500);}
  finally{client.release();}
}
