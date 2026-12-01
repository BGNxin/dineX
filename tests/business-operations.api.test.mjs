import assert from 'node:assert/strict';
import { randomBytes, randomUUID, scryptSync } from 'node:crypto';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { Pool } from 'pg';
import next from 'next';

const configuredUrl = process.env.DINEX_SUPERADMIN_TEST_DATABASE_URL;
if (!configuredUrl || /YOUR_PASSWORD|<your-postgresql-password>/i.test(configuredUrl)) {
  throw new Error('Set DINEX_SUPERADMIN_TEST_DATABASE_URL in .env.local to the isolated dinex_superadmin_test database.');
}
const databaseUrl = new URL(configuredUrl);
assert.equal(databaseUrl.pathname, '/dinex_superadmin_test', 'refusing to run outside dinex_superadmin_test');
if (process.env.DATABASE_URL) {
  const devUrl = new URL(process.env.DATABASE_URL);
  assert.notEqual(`${devUrl.host}${devUrl.pathname}`, `${databaseUrl.host}${databaseUrl.pathname}`, 'test database must differ from DATABASE_URL');
}

const schema = `api_test_${randomUUID().replaceAll('-', '')}`;
const quotedSchema = `"${schema}"`;
const baseTestUrl = databaseUrl.toString();
const scopedUrl = new URL(baseTestUrl);
scopedUrl.searchParams.set('options', `-c search_path=${schema},public`);
const isolatedUrl = scopedUrl.toString();
const testDistDir = '.next-e2e';
let app;
let server;
const adminPool = new Pool({ connectionString: baseTestUrl, max: 1 });

const passwordHash = (value) => {
  const salt = randomBytes(16);
  return `scrypt$${salt.toString('hex')}$${scryptSync(value, salt, 64).toString('hex')}`;
};
const readJson = async (response) => response.json().catch(() => ({}));
const jsonHeaders = (cookie) => ({ 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) });

async function main() {
  const setup = await adminPool.connect();
  let actorId;
  let secondOwnerId;
  let managerId;
  const ownerName = `e2e-${randomUUID().slice(0, 10)}`;
  const ownerPassword = `Test-${randomUUID()}-A9!`;
  const secondOwnerName = `e2e-${randomUUID().slice(0, 10)}`;
  const secondOwnerPassword = `Test-${randomUUID()}-C5!`;
  const managerName = `e2e-${randomUUID().slice(0, 10)}`;
  const managerPassword = `Test-${randomUUID()}-B7!`;
  try {
    await setup.query(`CREATE SCHEMA ${quotedSchema}`);
    await setup.query(`SET search_path TO ${quotedSchema}`);
    await setup.query(await readFile(resolve('db/schema.sql'), 'utf8'));
    const owner = await setup.query(`INSERT INTO dinex_users(username,display_name,role,password_hash) VALUES($1,'E2E owner','superadmin',$2) RETURNING id`, [ownerName, passwordHash(ownerPassword)]);
    actorId = owner.rows[0].id;
    const secondOwner = await setup.query(`INSERT INTO dinex_users(username,display_name,role,password_hash) VALUES($1,'E2E second owner','superadmin',$2) RETURNING id`, [secondOwnerName, passwordHash(secondOwnerPassword)]);
    secondOwnerId = secondOwner.rows[0].id;
    const manager = await setup.query(`INSERT INTO dinex_users(username,display_name,role,password_hash,permissions) VALUES($1,'E2E manager','manager',$2,'{}') RETURNING id`, [managerName, passwordHash(managerPassword)]);
    managerId = manager.rows[0].id;
  } finally { setup.release(); }

  process.env.DATABASE_URL = isolatedUrl;
  process.env.DINEX_TEST_DIST_DIR = testDistDir;
  process.env.NODE_ENV = 'development';
  process.env.ORDER_PROVIDER_NAME = 'dinex-isolated-e2e-provider';
  process.env.ORDER_PROVIDER_TOKEN = randomBytes(32).toString('hex');
  app = next({ dev: true, dir: process.cwd(), hostname: '127.0.0.1', port: 3011, webpack: true, conf: { distDir: testDistDir } });
  await app.prepare();
  const handle = app.getRequestHandler();
  server = createServer((request, response) => handle(request, response));
  await new Promise((resolveListen, rejectListen) => {
    server.once('error', rejectListen);
    server.listen(3011, '127.0.0.1', resolveListen);
  });

  const baseUrl = 'http://127.0.0.1:3011';
  async function request(path, { method = 'GET', cookie, body } = {}) {
    return fetch(`${baseUrl}${path}`, {
      method,
      headers: jsonHeaders(cookie),
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  }
  async function login(username, password) {
    const response = await request('/api/auth/login', { method: 'POST', body: { username, password } });
    assert.equal(response.status, 200, `login failed: ${(await readJson(response)).error ?? response.status}`);
    const cookieHeader = response.headers.getSetCookie?.()[0] ?? response.headers.get('set-cookie');
    assert.ok(cookieHeader, 'login response should set session cookie');
    return cookieHeader.split(';', 1)[0];
  }
  async function post(cookie, path, body) { return request(path, { method: 'POST', cookie, body }); }

  async function runIndividualOrderSmoke(username, password, cashAccountId, bankAccountId) {
    await new Promise((resolveRun, rejectRun) => {
      const child = spawn(process.execPath, ['--env-file-if-exists=.env.local', 'tests/individual-order-api-smoke.mjs'], {
        cwd: process.cwd(),
        env: {
          ...process.env,
          DATABASE_URL: isolatedUrl,
          DINEX_TEST_BASE_URL: 'http://127.0.0.1:3011',
          DINEX_TEST_USERNAME: username,
          DINEX_TEST_PASSWORD: password,
          DINEX_TEST_CASH_ACCOUNT_ID: cashAccountId,
          DINEX_TEST_BANK_ACCOUNT_ID: bankAccountId,
        },
        stdio: 'inherit',
      });
      child.once('error', rejectRun);
      child.once('exit', (code) => code === 0 ? resolveRun() : rejectRun(new Error(`Individual order API smoke test exited ${code}.`)));
    });
  }

  const ownerCookie = await login(ownerName, ownerPassword);
  const noSession = await request('/api/auth/me');
  assert.equal(noSession.status, 401);
  assert.equal((await readJson(noSession)).sessionEnded, false, 'a logged-out visitor is not told their session ended');
  const invalidSession = await request('/api/auth/me', { cookie: 'dinex_session=invalid-test-token' });
  assert.equal(invalidSession.status, 401);
  assert.equal((await readJson(invalidSession)).sessionEnded, true, 'an invalidated cookie is distinguished from no session');
  const activeSession = await request('/api/auth/me', { cookie: ownerCookie });
  assert.equal(activeSession.status, 200);
  assert.equal((await readJson(activeSession)).user.username, ownerName);
  const secondOwnerCookie = await login(secondOwnerName, secondOwnerPassword);
  const managerCookie = await login(managerName, managerPassword);
  const [deactivateFirst, deactivateSecond] = await Promise.all([
    request(`/api/users/${secondOwnerId}`, { method: 'PATCH', cookie: ownerCookie, body: { active: false } }),
    request(`/api/users/${actorId}`, { method: 'PATCH', cookie: secondOwnerCookie, body: { active: false } }),
  ]);
  assert.deepEqual([deactivateFirst.status, deactivateSecond.status].sort(), [200, 403], 'concurrent deactivation leaves one active owner and rejects the revoked actor');
  const activeOwner = await adminPool.connect();
  let activeOwnerUsername;
  try {
    await activeOwner.query(`SET search_path TO ${quotedSchema}`);
    const count = await activeOwner.query("SELECT count(*)::int AS count FROM dinex_users WHERE role='superadmin' AND active=true AND deleted_at IS NULL");
    assert.equal(count.rows[0].count, 1);
    activeOwnerUsername = (await activeOwner.query("SELECT username FROM dinex_users WHERE role='superadmin' AND active=true AND deleted_at IS NULL")).rows[0].username;
  } finally { activeOwner.release(); }
  const survivingOwnerCookie = activeOwnerUsername === ownerName ? ownerCookie : secondOwnerCookie;
  const survivingOwnerId = activeOwnerUsername === ownerName ? actorId : secondOwnerId;
  const operationOwnerSession = await request('/api/auth/me', { cookie: survivingOwnerCookie });
  assert.equal(operationOwnerSession.status, 200, 'the surviving Super Admin must retain an authenticated session');
  assert.equal((await readJson(operationOwnerSession)).user.role, 'superadmin', 'the selected operation actor must still be Super Admin');
  const profileDenied = await request('/api/business-profile', { cookie: managerCookie });
  assert.equal(profileDenied.status, 403, 'business profile reads require settings.view');
  const profileResponse = await request('/api/business-profile', { cookie: survivingOwnerCookie });
  assert.equal(profileResponse.status, 200);
  assert.equal((await readJson(profileResponse)).profile.businessName, 'DINEX');
  const profileUpdated = await request('/api/business-profile', { method: 'PATCH', cookie: survivingOwnerCookie, body: { businessName: 'E2E Local Canteen',contactPhone:'+91 98765 43210',contactEmail:'canteen@example.test',businessAddress:'Local test address',taxRegistrationId:'27ABCDE1234F1Z5',invoiceTaxNote:'Client confirmed registration details',gstRegistrationStatus:'regular',gstin:'27ABCDE1234F1Z5',supplierStateCode:'27',defaultSacCode:'996334',defaultQuoteValidityDays:7,defaultPaymentDueDays:15,msmeClassification:'not_applicable',udyamRegistrationNumber:'' } });
  assert.equal(profileUpdated.status, 200);
  const updatedProfile=(await readJson(profileUpdated)).profile;assert.equal(updatedProfile.businessName,'E2E Local Canteen');assert.equal(updatedProfile.contactPhone,'+91 98765 43210');assert.equal(updatedProfile.contactEmail,'canteen@example.test');assert.equal(updatedProfile.businessAddress,'Local test address');assert.equal(updatedProfile.taxRegistrationId,'27ABCDE1234F1Z5');assert.equal(updatedProfile.invoiceTaxNote,'Client confirmed registration details');
  assert.equal((await request('/api/business-profile', { method: 'PATCH', cookie: managerCookie, body: { businessName: 'Unauthorized edit' } })).status, 403);
  assert.equal((await request('/api/catering', { cookie: managerCookie })).status, 403, 'catering reads enforce per-user permission');
  assert.equal((await post(managerCookie, '/api/catering', { partyName:'Denied party',contactName:'Manager',phone:'9876543210',eventDate:'2026-12-01',mealSlot:'lunch',guestCount:30,idempotencyKey:`catering-denied-${randomUUID()}`})).status,403);
  const cateringKey=`catering-${randomUUID()}`;
  const cateringPayload={partyName:'E2E Event Organization',contactName:'Event Coordinator',phone:'+91 98765 43210',email:'events@example.test',eventDate:'2026-12-05',mealSlot:'lunch',guestCount:80,menuNotes:'Vegetarian lunch request',idempotencyKey:cateringKey};
  const cateringCreated=await post(survivingOwnerCookie,'/api/catering',cateringPayload);const cateringCreatedBody=await readJson(cateringCreated);assert.equal(cateringCreated.status,201,cateringCreatedBody.error);
  const cateringBooking=cateringCreatedBody.booking;assert.match(cateringBooking.reference,/^CAT-/);assert.equal(cateringBooking.status,'requested');
  const cateringRetry=await post(survivingOwnerCookie,'/api/catering',cateringPayload);assert.equal(cateringRetry.status,200,'duplicate submission returns the original booking');assert.equal((await readJson(cateringRetry)).booking.id,cateringBooking.id);
  assert.equal((await post(survivingOwnerCookie,'/api/catering',{...cateringPayload,guestCount:81})).status,409,'idempotency key cannot represent different booking data');
  const concurrentKey=`catering-concurrent-${randomUUID()}`;const concurrentPayload={...cateringPayload,idempotencyKey:concurrentKey,eventDate:'2026-12-06'};const concurrentBookings=await Promise.all([post(survivingOwnerCookie,'/api/catering',concurrentPayload),post(survivingOwnerCookie,'/api/catering',concurrentPayload)]);assert.deepEqual(concurrentBookings.map(response=>response.status).sort(),[200,201],'concurrent retries create only one booking');const concurrentBodies=await Promise.all(concurrentBookings.map(readJson));assert.equal(concurrentBodies[0].booking.id,concurrentBodies[1].booking.id);
  assert.equal((await post(survivingOwnerCookie,'/api/catering',{...cateringPayload,idempotencyKey:`catering-invalid-${randomUUID()}`,guestCount:0})).status,400);
  const cateringConfirmed=await request(`/api/catering/${cateringBooking.id}`,{method:'PATCH',cookie:survivingOwnerCookie,body:{status:'confirmed',reason:'Client confirmed event booking'}});assert.equal(cateringConfirmed.status,200);
  const cateringEdited=await request(`/api/catering/${cateringBooking.id}`,{method:'PATCH',cookie:survivingOwnerCookie,body:{guestCount:90,reason:'Guest count updated by client'}});assert.equal(cateringEdited.status,200);assert.equal((await readJson(cateringEdited)).booking.guestCount,90);
  const cateringCancelled=await request(`/api/catering/${cateringBooking.id}`,{method:'PATCH',cookie:survivingOwnerCookie,body:{status:'cancelled',reason:'Client cancelled event booking',idempotencyKey:`cancel-${randomUUID()}`}});assert.equal(cateringCancelled.status,200);
  const cateringDetail=await readJson(await request(`/api/catering/${cateringBooking.id}`,{cookie:survivingOwnerCookie}));assert.equal(cateringDetail.booking.status,'cancelled');assert.equal(cateringDetail.history.length,4,'create, confirm, edit and cancellation retain history');
  const cateringSearch=await readJson(await request('/api/catering?q=E2E%20Event%20Organization&status=cancelled',{cookie:survivingOwnerCookie}));assert.ok(cateringSearch.bookings.some(booking=>booking.id===cateringBooking.id),'search and status filters return the persisted booking');
  const cateringReport=await readJson(await request('/api/reports/overview?date=2026-12-05',{cookie:survivingOwnerCookie}));assert.equal(cateringReport.cateringBookings.bookings,1);assert.equal(cateringReport.cateringBookings.cancelled,1,'date-scoped report reflects persisted booking status');
  assert.equal((await request('/api/export/catering',{cookie:survivingOwnerCookie})).status,200);

  const termsDishResponse=await post(survivingOwnerCookie,'/api/dishes',{name:`E2E Terms Dish ${randomUUID().slice(0,6)}`,category:'Event catering',unitRate:10});const termsDish=(await readJson(termsDishResponse)).dish;assert.equal(termsDishResponse.status,201);
  const expiryBooking=(await readJson(await post(survivingOwnerCookie,'/api/catering',{partyName:'Quote Expiry Test',contactName:'Expiry Contact',phone:'+91 98765 43210',eventDate:'2026-12-10',mealSlot:'lunch',guestCount:20,venueStateCode:'27',idempotencyKey:`expiry-booking-${randomUUID()}`}))).booking;
  const expiryQuoteResponse=await post(survivingOwnerCookie,`/api/catering/${expiryBooking.id}/quotes`,{lines:[{dishId:termsDish.id,itemName:termsDish.name,mealSlot:'lunch',quantity:1,unitRate:10,taxTreatment:'not_applicable',taxComponent:'none',cgstAmount:'0',sgstAmount:'0',igstAmount:'0',taxAmount:0}],validUntil:'2026-12-07',cancellationTerms:'No cancellation charge',cancellationFeeAmount:'0',cancellationFeeTaxAmount:'0',reason:'Test expiring quote',idempotencyKey:`expiry-quote-${randomUUID()}`});
  const expiryQuoteBody=await readJson(expiryQuoteResponse);assert.equal(expiryQuoteResponse.status,201,expiryQuoteBody.error);
  const expiryAdmin=await adminPool.connect();try{await expiryAdmin.query(`SET search_path TO ${quotedSchema}`);await expiryAdmin.query('ALTER TABLE dinex_catering_quotes DISABLE TRIGGER dinex_catering_quotes_immutable');try{await expiryAdmin.query("UPDATE dinex_catering_quotes SET valid_until=CURRENT_DATE-1 WHERE id=$1",[expiryQuoteBody.quote.id]);}finally{await expiryAdmin.query('ALTER TABLE dinex_catering_quotes ENABLE TRIGGER dinex_catering_quotes_immutable');}}finally{expiryAdmin.release()}
  assert.equal((await request(`/api/catering/${expiryBooking.id}/quotes/${expiryQuoteBody.quote.id}`,{method:'PATCH',cookie:survivingOwnerCookie,body:{decision:'accepted',reason:'Attempt acceptance after expiry'}})).status,409,'expired quotes cannot be accepted');
  const expiredQuote=await readJson(await request(`/api/catering/${expiryBooking.id}/quotes`,{cookie:survivingOwnerCookie}));assert.equal(expiredQuote.quotes[0].status,'expired');

  const cancellationBookingResponse=await post(survivingOwnerCookie,'/api/catering',{partyName:'Cancellation Invoice Test',contactName:'Client Contact',phone:'+91 98765 43210',eventDate:'2026-12-10',mealSlot:'lunch',guestCount:25,venueStateCode:'27',idempotencyKey:`cancellation-booking-${randomUUID()}`});const cancellationBookingBody=await readJson(cancellationBookingResponse);const cancellationBooking=cancellationBookingBody.booking;assert.equal(cancellationBookingResponse.status,201,cancellationBookingBody.error);
  const cancellationQuoteResponse=await post(survivingOwnerCookie,`/api/catering/${cancellationBooking.id}/quotes`,{lines:[{dishId:termsDish.id,itemName:termsDish.name,mealSlot:'lunch',quantity:1,unitRate:10,taxTreatment:'not_applicable',taxComponent:'none',cgstAmount:'0',sgstAmount:'0',igstAmount:'0',taxAmount:0}],validUntil:'2026-12-07',cancellationTerms:'Agreed fixed cancellation fee of ₹100 plus manually confirmed tax',cancellationFeeAmount:'100',cancellationFeeTaxAmount:'18',reason:'Quote with client-approved cancellation terms',idempotencyKey:`cancellation-quote-${randomUUID()}`});const cancellationQuoteBody=await readJson(cancellationQuoteResponse);assert.equal(cancellationQuoteResponse.status,201,cancellationQuoteBody.error);
  assert.equal((await request(`/api/catering/${cancellationBooking.id}/quotes/${cancellationQuoteBody.quote.id}`,{method:'PATCH',cookie:survivingOwnerCookie,body:{decision:'accepted',reason:'Client accepted cancellation terms'}})).status,200);
  const cancelledBookingResponse=await request(`/api/catering/${cancellationBooking.id}`,{method:'PATCH',cookie:survivingOwnerCookie,body:{status:'cancelled',reason:'Client cancelled before kitchen work',idempotencyKey:`cancellation-${randomUUID()}`}});assert.equal(cancelledBookingResponse.status,200,(await readJson(cancelledBookingResponse)).error);
  const cancellationInvoicePayload={invoiceType:'cancellation',manuallyConfirmed:true,confirmationReason:'Owner confirmed the accepted fixed fee and tax',supplyDate:'2026-12-10',taxTreatment:'taxable',sacCode:'996334',taxRatePercent:'18',taxComponent:'cgst_sgst',cgstAmount:'9',sgstAmount:'9',igstAmount:'0',taxNote:'GST classification and tax amount manually checked',idempotencyKey:`cancellation-invoice-${randomUUID()}`};
  const cancellationInvoiceResponse=await post(survivingOwnerCookie,`/api/catering/${cancellationBooking.id}/invoices`,cancellationInvoicePayload);const cancellationInvoiceBody=await readJson(cancellationInvoiceResponse);assert.equal(cancellationInvoiceResponse.status,201,cancellationInvoiceBody.error);assert.equal(cancellationInvoiceBody.invoice.invoiceType,'cancellation');assert.equal(cancellationInvoiceBody.invoice.total,'118.00');assert.equal(cancellationInvoiceBody.invoice.dueDate,'2026-12-16');

  const managerGrants=['catering.view','catering.update','kitchen.view','kitchen.update','payments.record'];
  const grantUpdate=await request(`/api/users/${managerId}`,{method:'PATCH',cookie:survivingOwnerCookie,body:{permissions:managerGrants}});assert.equal(grantUpdate.status,200,(await readJson(grantUpdate)).error);
  const eventDishResponse=await post(survivingOwnerCookie,'/api/dishes',{name:`E2E Catering Dish ${randomUUID().slice(0,6)}`,category:'Event catering',unitRate:100});const eventDish=(await readJson(eventDishResponse)).dish;assert.equal(eventDishResponse.status,201);
  const commercialKey=`catering-commercial-${randomUUID()}`;
  const commercialBookingResponse=await post(survivingOwnerCookie,'/api/catering',{partyName:'Commercial Event Client',contactName:'Event Contact',phone:'+91 99887 76655',eventDate:'2026-12-08',mealSlots:['lunch','dinner'],guestCount:50,menuNotes:'Client-confirmed meal requirements',venueAddress:'Test event venue',venueStateCode:'27',recipientGstin:'27ABCDE1234F1Z5',recipientStateCode:'27',idempotencyKey:commercialKey});
  const commercialBooking=(await readJson(commercialBookingResponse)).booking;assert.equal(commercialBookingResponse.status,201);assert.deepEqual(commercialBooking.mealSlots,['lunch','dinner']);
  const quoteKey=`quote-${randomUUID()}`;
  const quotePayload={lines:[{dishId:eventDish.id,itemName:eventDish.name,mealSlot:'lunch',quantity:4,unitRate:100,taxTreatment:'taxable',sacCode:'996334',taxRatePercent:'18',taxComponent:'cgst_sgst',cgstAmount:'36',sgstAmount:'36',igstAmount:'0',taxAmount:72},{dishId:eventDish.id,itemName:eventDish.name,mealSlot:'dinner',quantity:2,unitRate:50,taxTreatment:'not_applicable',taxComponent:'none',cgstAmount:'0',sgstAmount:'0',igstAmount:'0',taxAmount:0}],taxNote:'Tax amounts manually confirmed per line',terms:'Client-confirmed event terms',validUntil:'2026-12-07',cancellationTerms:'No cancellation fee after 24 hours before service',cancellationFeeAmount:'0',cancellationFeeTaxAmount:'0',reason:'Offer prepared for client',idempotencyKey:quoteKey};
  assert.equal((await post(survivingOwnerCookie,`/api/catering/${commercialBooking.id}/quotes`,{...quotePayload,lines:quotePayload.lines.map(({taxAmount,...line})=>line)})).status,400,'quote cannot assume a zero tax amount');
  const offeredResponse=await post(survivingOwnerCookie,`/api/catering/${commercialBooking.id}/quotes`,quotePayload);const offered=(await readJson(offeredResponse)).quote;assert.equal(offeredResponse.status,201);assert.equal(offered.total,'572.00');assert.equal(offered.lines.length,2);assert.equal(offered.validUntil,'2026-12-07');
  const quoteRetry=await post(survivingOwnerCookie,`/api/catering/${commercialBooking.id}/quotes`,quotePayload);assert.equal(quoteRetry.status,200,'quote retry is idempotent');assert.equal((await readJson(quoteRetry)).quote.id,offered.id);
  assert.equal((await request(`/api/catering/${commercialBooking.id}/invoices`,{method:'POST',cookie:managerCookie,body:{}})).status,403,'invoice issuance remains owner-controlled even when staff can update catering');
  const acceptedQuote=await request(`/api/catering/${commercialBooking.id}/quotes/${offered.id}`,{method:'PATCH',cookie:managerCookie,body:{decision:'accepted',reason:'Client confirmed the offer by phone'}});const acceptedQuoteBody=await readJson(acceptedQuote);assert.equal(acceptedQuote.status,200,acceptedQuoteBody.error);assert.equal(acceptedQuoteBody.bookingStatus,'confirmed');
  const kitchenQueue=await readJson(await request('/api/catering/kitchen?eventDate=2026-12-08',{cookie:managerCookie}));assert.equal(kitchenQueue.items.length,2,'accepting a quote creates one kitchen line per menu item');
  const centreResponse=await post(managerCookie,'/api/kitchen/centres',{name:`Catering Centre ${randomUUID().slice(0,6)}`});const centreBody=await readJson(centreResponse);assert.equal(centreResponse.status,201,centreBody.error);
  const lunchFulfillment=kitchenQueue.items.find((item)=>item.mealSlot==='lunch');
  const assignmentResponse=await post(managerCookie,`/api/catering/fulfillment/${lunchFulfillment.fulfillmentId}/assignments`,{assignments:[{centreId:centreBody.centre.id,quantity:4}],reason:'Assign accepted lunch quantity to active centre'});const assignmentBody=await readJson(assignmentResponse);assert.equal(assignmentResponse.status,200,assignmentBody.error);
  const assignedQueue=await readJson(await request('/api/catering/kitchen?eventDate=2026-12-08',{cookie:managerCookie}));assert.equal(assignedQueue.items.find(item=>item.fulfillmentId===lunchFulfillment.fulfillmentId).assignments[0].centreName,centreBody.centre.name);
  assert.equal((await request(`/api/catering/fulfillment/${lunchFulfillment.fulfillmentId}`,{method:'PATCH',cookie:managerCookie,body:{stage:'prepared',quantity:3,reason:'Kitchen batch prepared'}})).status,200);
  assert.equal((await post(managerCookie,`/api/catering/fulfillment/${lunchFulfillment.fulfillmentId}/assignments`,{assignments:[{centreId:centreBody.centre.id,quantity:4}],reason:'Attempt to change routing after work began'})).status,409,'centre routing cannot be silently changed after kitchen progress');
  assert.equal((await request(`/api/catering/fulfillment/${lunchFulfillment.fulfillmentId}`,{method:'PATCH',cookie:managerCookie,body:{stage:'dispatched',quantity:4,reason:'Exceeds the prepared count'}})).status,409,'dispatched quantity cannot exceed prepared quantity');
  assert.equal((await request(`/api/catering/${commercialBooking.id}`,{method:'PATCH',cookie:survivingOwnerCookie,body:{status:'cancelled',reason:'Attempt to cancel accepted quote'}})).status,409,'accepted commercial terms cannot be silently cancelled');
  const billLines=offered.lines.map((line,index)=>index===0
    ? {quoteLineId:line.id,quantity:3,unitRate:90,taxTreatment:'taxable',sacCode:'996334',taxRatePercent:'18',taxComponent:'cgst_sgst',cgstAmount:'24.30',sgstAmount:'24.30',igstAmount:'0',taxAmount:48.6}
    : {quoteLineId:line.id,quantity:2,unitRate:40,taxTreatment:'not_applicable',taxComponent:'none',cgstAmount:'0',sgstAmount:'0',igstAmount:'0',taxAmount:0});
  const invoiceKey=`catering-invoice-${randomUUID()}`;
  assert.equal((await post(survivingOwnerCookie,`/api/catering/${commercialBooking.id}/invoices`,{quoteId:offered.id,lines:billLines,manuallyConfirmed:false,confirmationReason:'Not confirmed',idempotencyKey:invoiceKey})).status,400,'invoice cannot be issued without explicit staff confirmation');
  assert.equal((await post(survivingOwnerCookie,`/api/catering/${commercialBooking.id}/invoices`,{quoteId:offered.id,lines:billLines.map(({taxAmount,...line})=>line),manuallyConfirmed:true,confirmationReason:'Staff confirmed quantities and rates',idempotencyKey:`missing-tax-${randomUUID()}`})).status,400,'invoice tax amount must be entered explicitly per line');
  const invoiceResponse=await post(survivingOwnerCookie,`/api/catering/${commercialBooking.id}/invoices`,{quoteId:offered.id,lines:billLines,manuallyConfirmed:true,confirmationReason:'Staff confirmed final billed quantities, rates and tax amounts',taxNote:'Tax line values manually verified',idempotencyKey:invoiceKey});const invoiceBody=await readJson(invoiceResponse);const invoice=invoiceBody.invoice;assert.equal(invoiceResponse.status,201,invoiceBody.error);assert.equal(invoice.total,'398.60');assert.equal(invoice.outstanding,'398.60');assert.equal(invoice.dueDate,'2026-12-16');
  assert.equal((await post(survivingOwnerCookie,`/api/catering/${commercialBooking.id}/invoices`,{quoteId:offered.id,lines:billLines,manuallyConfirmed:true,confirmationReason:'Staff confirmed final billed quantities, rates and tax amounts',taxNote:'Tax line values manually verified',idempotencyKey:invoiceKey})).status,200,'invoice issuance retry returns the original invoice');
  const cateringCashAccountBody=await readJson(await post(survivingOwnerCookie,'/api/cashbook/accounts',{name:`Catering Cash ${randomUUID().slice(0,6)}`,accountType:'cash',openingBalance:0,openingDate:'2026-12-08'}));
  const cateringBankAccountBody=await readJson(await post(survivingOwnerCookie,'/api/cashbook/accounts',{name:`Catering Bank ${randomUUID().slice(0,6)}`,accountType:'bank',bankName:'Test Bank',accountSuffix:'6789',openingBalance:0,openingDate:'2026-12-08'}));
  const cateringCashAccount=cateringCashAccountBody.account;const cateringBankAccount=cateringBankAccountBody.account;assert.ok(cateringCashAccount?.id&&cateringBankAccount?.id,'isolated cashbook accounts are available to record catering receipts');
  const depositPayload={amount:100,method:'cash',accountId:cateringCashAccount.id,occurredOn:'2026-12-08',note:'Client event deposit',idempotencyKey:`catering-deposit-${randomUUID()}`};
  const depositResponse=await post(managerCookie,`/api/catering/${commercialBooking.id}/payments`,depositPayload);const depositPayment=(await readJson(depositResponse)).payment;assert.equal(depositResponse.status,201,'payment recording permission allows staff to record receipts');assert.equal(depositPayment.availableAdvance,'100.00');
  const depositRetry=await post(managerCookie,`/api/catering/${commercialBooking.id}/payments`,depositPayload);assert.equal(depositRetry.status,200,'payment retry is idempotent');
  const allocationKey=`catering-allocation-${randomUUID()}`;
  const allocationBody={allocations:[{invoiceId:invoice.id,amount:60}],reason:'Allocate part of event deposit',idempotencyKey:allocationKey};
  assert.equal((await post(managerCookie,`/api/catering/payments/${depositPayment.id}/allocations`,allocationBody)).status,201);
  assert.equal((await post(managerCookie,`/api/catering/payments/${depositPayment.id}/allocations`,allocationBody)).status,200,'allocation retries are idempotent');
  const collectionPayload={amount:50,method:'upi',accountId:cateringBankAccount.id,occurredOn:'2026-12-08',note:'Partial event balance',allocations:[{invoiceId:invoice.id,amount:25}],idempotencyKey:`catering-collection-${randomUUID()}`};
  const collectionResponse=await post(managerCookie,`/api/catering/${commercialBooking.id}/payments`,collectionPayload);const collectionBody=await readJson(collectionResponse);const collectionPayment=collectionBody.payment;assert.equal(collectionResponse.status,201,collectionBody.error);
  const allocationOverpay=await post(managerCookie,`/api/catering/payments/${depositPayment.id}/allocations`,{allocations:[{invoiceId:invoice.id,amount:100}],reason:'Over-allocate test',idempotencyKey:`over-allocation-${randomUUID()}`});assert.equal(allocationOverpay.status,409,'concurrent-safe allocation rejects amounts above payment or invoice balance');
  const creditResponse=await post(survivingOwnerCookie,`/api/catering/invoices/${invoice.id}/credit-notes`,{amount:25,reason:'Client-approved quantity correction',idempotencyKey:`catering-credit-${randomUUID()}`});assert.equal(creditResponse.status,201,(await readJson(creditResponse)).error);
  assert.equal((await post(managerCookie,`/api/catering/payments/${collectionPayment.id}/refund`,{amount:10,method:'bank',accountId:cateringBankAccount.id,occurredOn:'2026-12-09',invoiceId:invoice.id,reason:'Client refund against partial collection',idempotencyKey:`refund-denied-${randomUUID()}`})).status,403,'refund is owner-authorized');
  const refundPayload={amount:10,method:'bank',accountId:cateringBankAccount.id,occurredOn:'2026-12-09',invoiceId:invoice.id,reason:'Client refund against partial collection',idempotencyKey:`catering-refund-${randomUUID()}`};
  const refundResponse=await post(survivingOwnerCookie,`/api/catering/payments/${collectionPayment.id}/refund`,refundPayload);const refundBody=await readJson(refundResponse);assert.equal(refundResponse.status,201,refundBody.error);
  assert.equal((await post(survivingOwnerCookie,`/api/catering/payments/${collectionPayment.id}/refund`,refundPayload)).status,200,'refund retries are idempotent');
  assert.equal((await post(managerCookie,`/api/catering/invoices/${invoice.id}/credit-notes`,{amount:1,reason:'Unauthorized credit',idempotencyKey:`manager-credit-${randomUUID()}`})).status,403,'credit notes are owner-controlled');
  assert.equal((await post(managerCookie,`/api/catering/payments/${depositPayment.id}/reversal`,{reason:'Manager cannot reverse a receipt'})).status,403,'payment reversal remains owner-controlled');
  assert.equal((await post(survivingOwnerCookie,`/api/catering/payments/${depositPayment.id}/reversal`,{reason:'Correct test receipt'})).status,200,'owner can reverse a posted receipt');
  const paymentLedger=await readJson(await request(`/api/catering/${commercialBooking.id}/payments`,{cookie:survivingOwnerCookie}));assert.equal(paymentLedger.balances.collected,'40.00');assert.equal(paymentLedger.balances.advance,'25.00');assert.equal(paymentLedger.balances.outstanding,'358.60');assert.equal(paymentLedger.payments.find((payment)=>payment.id===depositPayment.id).availableAdvance,'0','a reversed receipt no longer appears as available advance');assert.equal(paymentLedger.payments.find((payment)=>payment.id===collectionPayment.id).refunds.length,1,'refund history is available with the payment');
  const cateringFinance=(await readJson(await request('/api/reports/overview?date=2026-12-08',{cookie:survivingOwnerCookie}))).cateringFinance;assert.equal(cateringFinance.invoiced,'491.60','all-time report includes service and cancellation invoices net of credits');assert.equal(cateringFinance.credits,'25.00');assert.equal(cateringFinance.collected,'40.00');assert.equal(cateringFinance.allocated,'15.00');assert.equal(cateringFinance.advances,'25.00');assert.equal(cateringFinance.outstanding,'476.60');
  const cashEvents=await readJson(await request('/api/cashbook?from=2026-12-08&to=2026-12-08',{cookie:survivingOwnerCookie}));assert.equal(cashEvents.entries.some((entry)=>entry.source==='catering-payment'&&entry.date==='2026-12-08'),true,'catering receipts use their entered event date in cashbook filtering');assert.equal(cashEvents.entries.some((entry)=>entry.source==='catering-refund'),false,'refund outflows are filtered by their recorded refund date');assert.equal(cashEvents.entries.some((entry)=>entry.source==='catering-reversal'),false,'later reversals are recorded on the reversal date instead');const refundCashEvents=await readJson(await request('/api/cashbook?from=2026-12-09&to=2026-12-09',{cookie:survivingOwnerCookie}));assert.equal(refundCashEvents.entries.some((entry)=>entry.source==='catering-refund'&&entry.date==='2026-12-09'),true,'refund appears as a dated cashbook outflow');

  const profileForMsme={businessName:'E2E Local Canteen',contactPhone:'+91 98765 43210',contactEmail:'canteen@example.test',businessAddress:'Local test address',taxRegistrationId:'27ABCDE1234F1Z5',invoiceTaxNote:'Client confirmed registration details',gstRegistrationStatus:'regular',gstin:'27ABCDE1234F1Z5',supplierStateCode:'27',defaultSacCode:'996334',defaultQuoteValidityDays:7,defaultPaymentDueDays:15,msmeClassification:'micro',udyamRegistrationNumber:'UDYAM-TEST-123'};
  assert.equal((await request('/api/business-profile',{method:'PATCH',cookie:survivingOwnerCookie,body:profileForMsme})).status,200,'isolated profile can exercise MSME invoice terms');
  const msmeBookingResponse=await post(survivingOwnerCookie,'/api/catering',{partyName:'MSME Terms Test',contactName:'Client Contact',phone:'+91 98765 43210',eventDate:'2026-11-30',mealSlot:'lunch',guestCount:10,venueStateCode:'27',idempotencyKey:`msme-booking-${randomUUID()}`});const msmeBooking=(await readJson(msmeBookingResponse)).booking;assert.equal(msmeBookingResponse.status,201);
  const msmeQuoteBody=await readJson(await post(survivingOwnerCookie,`/api/catering/${msmeBooking.id}/quotes`,{lines:[{dishId:termsDish.id,itemName:termsDish.name,mealSlot:'lunch',quantity:1,unitRate:100,taxTreatment:'not_applicable',taxComponent:'none',cgstAmount:'0',sgstAmount:'0',igstAmount:'0',taxAmount:0}],validUntil:'2026-12-07',cancellationTerms:'No cancellation fee',cancellationFeeAmount:'0',cancellationFeeTaxAmount:'0',reason:'MSME acceptance date test',idempotencyKey:`msme-quote-${randomUUID()}`}));
  assert.equal((await request(`/api/catering/${msmeBooking.id}/quotes/${msmeQuoteBody.quote.id}`,{method:'PATCH',cookie:survivingOwnerCookie,body:{decision:'accepted',reason:'Client accepted quote'}})).status,200);
  const msmeInvoiceBase={quoteId:msmeQuoteBody.quote.id,lines:[{quoteLineId:msmeQuoteBody.quote.lines[0].id,quantity:1,unitRate:100,taxTreatment:'not_applicable',taxComponent:'none',cgstAmount:'0',sgstAmount:'0',igstAmount:'0',taxAmount:0}],manuallyConfirmed:true,confirmationReason:'Owner confirmed billed amount and terms'};
  assert.equal((await post(survivingOwnerCookie,`/api/catering/${msmeBooking.id}/invoices`,{...msmeInvoiceBase,idempotencyKey:`msme-missing-acceptance-${randomUUID()}`})).status,400,'registered micro enterprise invoice requires acceptance/deemed acceptance date');
  assert.equal((await post(survivingOwnerCookie,`/api/catering/${msmeBooking.id}/invoices`,{...msmeInvoiceBase,acceptanceDate:'2026-11-30',dueDate:'2027-01-15',idempotencyKey:`msme-late-due-${randomUUID()}`})).status,400,'due date cannot exceed 45 days from acceptance/deemed acceptance');
  const msmeInvoiceResponse=await post(survivingOwnerCookie,`/api/catering/${msmeBooking.id}/invoices`,{...msmeInvoiceBase,acceptanceDate:'2026-11-30',idempotencyKey:`msme-valid-terms-${randomUUID()}`});const msmeInvoiceBody=await readJson(msmeInvoiceResponse);assert.equal(msmeInvoiceResponse.status,201,msmeInvoiceBody.error);assert.equal(msmeInvoiceBody.invoice.acceptanceDate,'2026-11-30');assert.equal(msmeInvoiceBody.invoice.dueDate,'2026-12-16');
  const restoredProfile={...profileForMsme,msmeClassification:'not_applicable',udyamRegistrationNumber:''};assert.equal((await request('/api/business-profile',{method:'PATCH',cookie:survivingOwnerCookie,body:restoredProfile})).status,200,'isolated profile fixture is restored after MSME coverage');
  const emptyOverview = await request('/api/reports/overview', { cookie: survivingOwnerCookie });
  assert.equal(emptyOverview.status, 200);
  const emptyOverviewBody = await readJson(emptyOverview);
  assert.equal(emptyOverviewBody.hospitalOperations.orders, 0, 'empty database overview starts without fixture records');
  assert.equal(emptyOverviewBody.billing.hospitals.invoices, 0);
  assert.equal(emptyOverviewBody.procurement.purchases, 0);
  assert.equal((await request(`/api/users/${survivingOwnerId}`, { method: 'PATCH', cookie: survivingOwnerCookie, body: { active: false } })).status, 400, 'self-deactivation remains rejected');
  assert.equal((await request(`/api/users/${survivingOwnerId}`, { method: 'PATCH', cookie: survivingOwnerCookie, body: { role: 'admin' } })).status, 400, 'self-demotion remains rejected');
  assert.equal((await request(`/api/users/${survivingOwnerId}`, { method: 'DELETE', cookie: survivingOwnerCookie })).status, 400, 'self-deletion remains rejected');
  const verifyLastOwner = await adminPool.connect();
  try {
    await verifyLastOwner.query(`SET search_path TO ${quotedSchema}`);
    const count = await verifyLastOwner.query("SELECT count(*)::int AS count FROM dinex_users WHERE role='superadmin' AND active=true AND deleted_at IS NULL");
    assert.equal(count.rows[0].count, 1, 'rejected self-targeted changes preserve the final active owner');
  } finally { verifyLastOwner.release(); }
  const ownerCookieForOperations = survivingOwnerCookie;
  assert.equal((await post(managerCookie, '/api/cashbook/accounts', { name: 'Denied account', accountType: 'cash', openingDate: '2026-11-12' })).status, 403, 'account creation enforces cashbook.create');
  const cashAccountResponse = await post(ownerCookieForOperations, '/api/cashbook/accounts', { name: `E2E Cash ${randomUUID().slice(0,6)}`, accountType: 'cash', openingBalance: 10000, openingDirection: 'in', openingDate: '2026-11-12' });
  const cashAccountBody = await readJson(cashAccountResponse);
  assert.equal(cashAccountResponse.status, 201, cashAccountBody.error);
  const cashAccount = cashAccountBody.account;
  const bankAccountResponse = await post(ownerCookieForOperations, '/api/cashbook/accounts', { name: `E2E Bank ${randomUUID().slice(0,6)}`, accountType: 'bank', bankName: 'Test Bank', accountSuffix: '1234', openingBalance: 20000, openingDirection: 'in', openingDate: '2026-11-12' });
  const bankAccountBody = await readJson(bankAccountResponse);
  assert.equal(bankAccountResponse.status, 201, bankAccountBody.error);
  const bankAccount = bankAccountBody.account;
  assert.equal((await request(`/api/cashbook/accounts/${cashAccount.id}`, { method: 'PATCH', cookie: ownerCookieForOperations, body: { openingBalance: 1 } })).status, 409, 'opening balance cannot be silently changed');
  assert.equal((await request(`/api/cashbook/accounts/${cashAccount.id}`, { cookie: ownerCookieForOperations })).status, 200, 'account audit history is available');
  assert.equal((await request(`/api/cashbook/accounts/${bankAccount.id}`, { method: 'PATCH', cookie: ownerCookieForOperations, body: { accountSuffix: 'invalid' } })).status, 400, 'invalid account edits are rejected and rolled back');
  assert.equal((await request(`/api/cashbook/accounts/${bankAccount.id}`, { cookie: ownerCookieForOperations })).status, 200, 'account endpoint remains usable after validation failure');
  assert.equal((await post(ownerCookieForOperations, '/api/cashbook/accounts', { name: cashAccount.name.toLowerCase(), accountType: 'cash', openingBalance: 0, openingDate: '2026-11-12' })).status, 409, 'normalized duplicate account names are rejected');
  assert.equal((await post(ownerCookieForOperations, '/api/cashbook', { direction: 'in', accountId: bankAccount.id, category: 'Bad cash', amount: 1, method: 'cash', occurredOn: '2026-11-12', note: 'Wrong account method', idempotencyKey: `cashbook-${randomUUID()}` })).status, 400, 'cash payments must map to a cash account');
  const transferPayload = { fromAccountId: cashAccount.id, toAccountId: bankAccount.id, transferType: 'deposit', amount: 250, occurredOn: '2026-11-12', description: 'E2E cash deposit', reference: 'E2E-DEP-1', idempotencyKey: `transfer-${randomUUID()}` };
  const deposit = await post(ownerCookieForOperations, '/api/cashbook/transfers', transferPayload);
  const depositBody = await readJson(deposit);
  assert.equal(deposit.status, 201, depositBody.error);
  assert.equal((await post(ownerCookieForOperations, '/api/cashbook/transfers', transferPayload)).status, 200, 'transfer retry is idempotent');
  const depositId = depositBody.transferId;
  let accountLedger = await readJson(await request('/api/cashbook/accounts', { cookie: ownerCookieForOperations }));
  assert.equal(accountLedger.accounts.find((item) => item.id === cashAccount.id).balance, 9750);
  assert.equal(accountLedger.accounts.find((item) => item.id === bankAccount.id).balance, 20250);
  assert.equal((await post(ownerCookieForOperations, '/api/cashbook/transfers', { ...transferPayload, idempotencyKey: `transfer-${randomUUID()}`, toAccountId: cashAccount.id })).status, 400, 'an account cannot transfer to itself');
  const dailyClose = await readJson(await request('/api/cashbook/closing?date=2026-11-12', { cookie: ownerCookieForOperations }));
  assert.equal(dailyClose.accounts.find((item) => item.id === cashAccount.id).closingBalance, 9750);
  assert.equal(dailyClose.reconciled, false, 'daily close is a calculated balance, not a locked bank reconciliation');
  assert.equal((await post(managerCookie, `/api/cashbook/transfers/${depositId}/reversal`, { reason: 'Unauthorized transfer reversal' })).status, 403);
  assert.equal((await post(ownerCookieForOperations, `/api/cashbook/transfers/${depositId}/reversal`, { reason: 'Correct test cash deposit' })).status, 200);
  accountLedger = await readJson(await request('/api/cashbook/accounts', { cookie: ownerCookieForOperations }));
  assert.equal(accountLedger.accounts.find((item) => item.id === cashAccount.id).balance, 10000, 'transfer reversal restores source balance');
  assert.equal(accountLedger.accounts.find((item) => item.id === bankAccount.id).balance, 20000, 'transfer reversal restores destination balance');
  await runIndividualOrderSmoke(activeOwnerUsername, activeOwnerUsername === ownerName ? ownerPassword : secondOwnerPassword, cashAccount.id, bankAccount.id);
  assert.equal((await request('/api/hospitals', { cookie: managerCookie })).status, 403, 'ungranted manager cannot read hospital records');
  assert.equal((await request('/canteen', { cookie: ownerCookieForOperations })).status, 200, 'the canteen operations page is available to authorized staff');

  const hospitalResponse = await post(ownerCookieForOperations, '/api/hospitals', { name: `API Hospital ${randomUUID().slice(0, 6)}`, contact: 'Unit 4', location: 'Pune' });
  assert.equal(hospitalResponse.status, 201);
  const hospital = (await readJson(hospitalResponse)).hospital;
  assert.ok(hospital.id);
  assert.equal((await request(`/api/hospitals/${hospital.id}`, { cookie: ownerCookieForOperations })).status, 200);
  const hospitalUpdated = await request(`/api/hospitals/${hospital.id}`, { method: 'PATCH', cookie: ownerCookieForOperations, body: { contact: 'Unit 5' } });
  assert.equal(hospitalUpdated.status, 200);
  assert.equal((await readJson(hospitalUpdated)).hospital.contact, 'Unit 5');
  const secondaryHospitalResponse = await post(ownerCookieForOperations, '/api/hospitals', { name: `Inactive Hospital ${randomUUID().slice(0, 6)}` });
  const secondaryHospital = (await readJson(secondaryHospitalResponse)).hospital;
  assert.equal(secondaryHospitalResponse.status, 201);
  assert.equal((await request(`/api/hospitals/${secondaryHospital.id}`, { method: 'PATCH', cookie: ownerCookieForOperations, body: { active: false } })).status, 200);
  const inactiveList = await request('/api/hospitals?includeInactive=true', { cookie: ownerCookieForOperations });
  assert.ok((await readJson(inactiveList)).hospitals.some((item) => item.id === secondaryHospital.id && item.active === false));
  const inactiveHospitalOrder = await post(ownerCookieForOperations, '/api/hospital-orders', { hospitalId: secondaryHospital.id, serviceDate: '2026-11-12', mealSlot: 'lunch', lines: [{ description: 'Inactive hospital meal', requestedQuantity: 1 }] });
  assert.equal(inactiveHospitalOrder.status, 404, 'inactive hospitals cannot receive new orders');
  assert.equal((await request(`/api/hospitals/${secondaryHospital.id}`, { method: 'PATCH', cookie: ownerCookieForOperations, body: { active: true } })).status, 200);
  assert.equal((await request(`/api/hospitals/${hospital.id}`, { method: 'PATCH', cookie: managerCookie, body: { active: false } })).status, 403, 'ungranted manager cannot change hospital status');

  const dishResponse = await post(ownerCookieForOperations, '/api/dishes', { name: `API Thursday Meal ${randomUUID().slice(0, 6)}`, category: 'Lunch', unitRate: 75 });
  assert.equal(dishResponse.status, 201);
  const dish = (await readJson(dishResponse)).dish;
  const csvImport = await post(ownerCookieForOperations, '/api/dishes/import?preview=true', { csv: 'name,local_name,category,unit_rate\nDemo Poha,पोहे,Breakfast,42.50', preview: true });
  const csvPreviewBody = await readJson(csvImport);
  assert.equal(csvImport.status, 200); assert.equal(csvPreviewBody.count, 1); assert.equal(csvPreviewBody.creates, 1);
  const csvCommit = await post(ownerCookieForOperations, '/api/dishes/import', { csv: 'name,local_name,category,unit_rate\nDemo Poha,पोहे,Breakfast,42.50' });
  const csvCommitBody = await readJson(csvCommit);
  assert.equal(csvCommit.status, 200); assert.equal(csvCommitBody.count, 1);
  const csvRepeat = await post(ownerCookieForOperations, '/api/dishes/import', { csv: 'name,local_name,category,unit_rate\nDemo poha,पोहे,Breakfast,42.50' });
  const csvRepeatBody = await readJson(csvRepeat);
  assert.equal(csvRepeat.status, 200); assert.equal(csvRepeatBody.count, 1); assert.equal(csvRepeatBody.dishes[0].id, csvCommitBody.dishes[0].id, 'normalized duplicate names update the same dish ID');
  const menuResponse = await post(ownerCookieForOperations, '/api/menu/weekly', { weekStart: '2026-11-09', items: [{ weekday: 4, mealSlot: 'lunch', dishId: dish.id, available: true, isSpecial: true }] });
  assert.equal(menuResponse.status, 201);
  const menu = (await readJson(menuResponse)).schedule;
  assert.equal(menu.items[0].isSpecial, true);
  assert.equal((await post(ownerCookieForOperations, `/api/menu/weekly/${menu.id}/publish`, {})).status, 200);
  const staffMenu = await request('/api/menu/weekly?weekStart=2026-11-09', { cookie: ownerCookieForOperations });
  const staffMenuBody = await readJson(staffMenu);
  assert.equal(staffMenuBody.schedules[0].items[0].dishId, dish.id);
  assert.equal(staffMenuBody.schedules[0].items[0].isSpecial, true);
  const publicMenu = await request('/api/menu/public?date=2026-11-12');
  assert.equal(publicMenu.status, 200);
  const publicMenuBody = await readJson(publicMenu);
  assert.equal(publicMenuBody.menu[0].dishId, dish.id);
  assert.equal(publicMenuBody.menu[0].isSpecial, true);
  const duplicateDailySpecial = await post(ownerCookieForOperations, '/api/menu/weekly', { weekStart: '2026-11-09', items: [
    { weekday: 5, mealSlot: 'breakfast', dishId: dish.id, isSpecial: true },
    { weekday: 5, mealSlot: 'lunch', dishId: dish.id, isSpecial: true },
  ] });
  assert.equal(duplicateDailySpecial.status, 400, 'only one dish may be designated special for a weekday');

  const hospitalOrderResponse = await post(ownerCookieForOperations, '/api/hospital-orders', { hospitalId: hospital.id, serviceDate: '2026-11-12', mealSlot: 'lunch', lines: [{ dishId: dish.id, description: dish.name, requestedQuantity: 30 }] });
  assert.equal(hospitalOrderResponse.status, 201);
  const duplicateHospitalOrder = await post(ownerCookieForOperations, '/api/hospital-orders', { hospitalId: hospital.id, serviceDate: '2026-11-12', mealSlot: 'lunch', lines: [{ description: 'Duplicate', requestedQuantity: 1 }] });
  assert.equal(duplicateHospitalOrder.status, 409, 'one hospital order per date and slot is enforced');
  let hospitalOrder = (await readJson(hospitalOrderResponse)).order;
  assert.equal(hospitalOrder.status, 'draft');
  assert.equal(hospitalOrder.lines[0].fulfilledQuantity, null);
  await request(`/api/users/${managerId}`,{method:'PATCH',cookie:ownerCookieForOperations,body:{permissions:managerGrants.filter((permission)=>permission!=='catering.update')}});
  assert.equal((await post(managerCookie, '/api/hospital-orders', { hospitalId: hospital.id, serviceDate: '2026-11-12', mealSlot: 'tea', lines: [{ description: 'Denied line', requestedQuantity: 1 }] })).status, 403, 'ungranted manager cannot create hospital orders');
  assert.equal((await request(`/api/hospital-orders/${hospitalOrder.id}/quantities`, { method: 'PATCH', cookie: managerCookie, body: { reason: 'Unauthorized correction', lines: [{ lineId: hospitalOrder.lines[0].id, requestedQuantity: 30, confirmedQuantity: 25 }] } })).status, 403, 'ungranted manager cannot correct quantities');
  assert.equal((await post(managerCookie, `/api/hospital-orders/${hospitalOrder.id}/fulfill`, { reason: 'Unauthorized fulfillment', lines: [{ lineId: hospitalOrder.lines[0].id, fulfilledQuantity: 20 }] })).status, 403, 'ungranted manager cannot record fulfillment');
  assert.equal((await post(managerCookie, `/api/hospital-orders/${hospitalOrder.id}/cancel`, { reason: 'Unauthorized cancellation' })).status, 403, 'ungranted manager cannot cancel orders');
  await request(`/api/users/${managerId}`,{method:'PATCH',cookie:ownerCookieForOperations,body:{permissions:managerGrants}});
  const draftCorrection = await request(`/api/hospital-orders/${hospitalOrder.id}`, { method: 'PATCH', cookie: ownerCookieForOperations, body: { reason: 'Correct original request', note: 'Ward count revised', lines: [{ dishId: dish.id, description: dish.name, requestedQuantity: 32 }] } });
  assert.equal(draftCorrection.status, 200);
  hospitalOrder = (await readJson(draftCorrection)).order;
  assert.equal(hospitalOrder.lines[0].requestedQuantity, 32);
  const confirmation = await post(ownerCookieForOperations, `/api/hospital-orders/${hospitalOrder.id}/confirm`, { reason: 'Daily meal count confirmed', lines: [{ lineId: hospitalOrder.lines[0].id, confirmedQuantity: 25 }] });
  const confirmationBody = await readJson(confirmation);
  assert.equal(confirmation.status, 200, confirmationBody.error);
  assert.equal(confirmationBody.order.lines[0].confirmedQuantity, 25);
  const quantityCorrection = await request(`/api/hospital-orders/${hospitalOrder.id}/quantities`, { method: 'PATCH', cookie: ownerCookieForOperations, body: { reason: 'Ward called with final count', lines: [{ lineId: hospitalOrder.lines[0].id, requestedQuantity: 31, confirmedQuantity: 24 }] } });
  const quantityCorrectionBody = await readJson(quantityCorrection);
  assert.equal(quantityCorrection.status, 200, quantityCorrectionBody.error);
  const correctedOrder = quantityCorrectionBody.order;
  assert.equal(correctedOrder.lines[0].requestedQuantity, 31);
  assert.equal(correctedOrder.lines[0].confirmedQuantity, 24);
  const fulfilment = await post(ownerCookieForOperations, `/api/hospital-orders/${hospitalOrder.id}/fulfill`, { reason: 'Ward delivery count recorded', lines: [{ lineId: hospitalOrder.lines[0].id, fulfilledQuantity: 21 }] });
  const fulfilledOrder = (await readJson(fulfilment)).order;
  assert.equal(fulfilment.status, 200);
  assert.equal(fulfilledOrder.status, 'fulfilled');
  assert.equal(fulfilledOrder.lines[0].requestedQuantity, 31);
  assert.equal(fulfilledOrder.lines[0].confirmedQuantity, 24);
  assert.equal(fulfilledOrder.lines[0].fulfilledQuantity, 21);
  assert.equal((await post(ownerCookieForOperations, `/api/hospital-orders/${hospitalOrder.id}/cancel`, { reason: 'Already fulfilled order' })).status, 409, 'fulfilled orders cannot be cancelled');
  assert.equal((await request(`/api/hospital-orders/${hospitalOrder.id}/quantities`, { method: 'PATCH', cookie: ownerCookieForOperations, body: { reason: 'Too late to change', lines: [{ lineId: hospitalOrder.lines[0].id, requestedQuantity: 30, confirmedQuantity: 20 }] } })).status, 409, 'fulfilled quantities cannot be silently rewritten');
  const eligibleOrders = await request(`/api/hospital-orders?hospitalId=${hospital.id}&status=eligible`, { cookie: ownerCookieForOperations });
  assert.ok((await readJson(eligibleOrders)).orders.some((order) => order.id === hospitalOrder.id), 'fulfilled orders remain eligible for explicit manual billing');

  await request(`/api/users/${managerId}`,{method:'PATCH',cookie:ownerCookieForOperations,body:{permissions:managerGrants.filter((permission)=>!['kitchen.view','kitchen.update'].includes(permission))}});
  assert.equal((await request('/api/kitchen/centres', { cookie: managerCookie })).status, 403, 'kitchen reads require their explicit permission');
  assert.equal((await post(managerCookie, '/api/kitchen/centres', { name: 'Denied centre' })).status, 403, 'kitchen configuration is authorized server-side');
  const centreAResponse = await post(ownerCookieForOperations, '/api/kitchen/centres', { name: 'E2E North Kitchen' });
  const centreA = (await readJson(centreAResponse)).centre;
  assert.equal(centreAResponse.status, 201);
  const centreBResponse = await post(ownerCookieForOperations, '/api/kitchen/centres', { name: 'E2E South Kitchen' });
  const centreB = (await readJson(centreBResponse)).centre;
  assert.equal(centreBResponse.status, 201);
  assert.equal((await post(ownerCookieForOperations, '/api/kitchen/centres', { name: 'e2e north kitchen' })).status, 409, 'normalized centre names are unique');
  const kitchenOrderResponse = await post(ownerCookieForOperations, '/api/hospital-orders', { hospitalId: hospital.id, serviceDate: '2026-11-13', mealSlot: 'lunch', lines: [{ description: 'Kitchen flow meal', requestedQuantity: 20 }] });
  const kitchenOrder = (await readJson(kitchenOrderResponse)).order;
  assert.equal(kitchenOrderResponse.status, 201);
  const kitchenConfirmed = await post(ownerCookieForOperations, `/api/hospital-orders/${kitchenOrder.id}/confirm`, { reason: 'Kitchen quantity confirmed', lines: [{ lineId: kitchenOrder.lines[0].id, confirmedQuantity: 20 }] });
  assert.equal(kitchenConfirmed.status, 200);
  assert.equal((await request(`/api/kitchen/hospital-orders?serviceDate=2026-11-13`, { cookie: managerCookie })).status, 403);
  const assignmentPayload = { reason: 'Split meal production across centres', lines: [{ lineId: kitchenOrder.lines[0].id, centres: [{ centreId: centreA.id, quantity: 8 }, { centreId: centreB.id, quantity: 12 }] }] };
  assert.equal((await request(`/api/kitchen/hospital-orders/${kitchenOrder.id}/assignments`, { method: 'PUT', cookie: ownerCookieForOperations, body: { ...assignmentPayload, lines: [{ ...assignmentPayload.lines[0], centres: [{ centreId: centreA.id, quantity: 8 }, { centreId: centreB.id, quantity: 11 }] }] } })).status, 400, 'split assignments must equal the confirmed line quantity');
  assert.equal((await request(`/api/kitchen/hospital-orders/${kitchenOrder.id}/assignments`, { method: 'PUT', cookie: ownerCookieForOperations, body: assignmentPayload })).status, 200);
  assert.equal((await request(`/api/kitchen/hospital-orders/${kitchenOrder.id}/assignments`, { method: 'PUT', cookie: ownerCookieForOperations, body: assignmentPayload })).status, 200, 'retries with identical assignments are safe');
  const kitchenBoardBefore = await readJson(await request('/api/kitchen/hospital-orders?serviceDate=2026-11-13', { cookie: ownerCookieForOperations }));
  const savedKitchenOrder = kitchenBoardBefore.orders.find((order) => order.id === kitchenOrder.id);
  assert.equal(savedKitchenOrder.lines[0].allocations.length, 2);
  assert.equal(savedKitchenOrder.lines[0].allocations.reduce((sum, item) => sum + item.assignedQuantity, 0), 20);
  const allocationA = savedKitchenOrder.lines[0].allocations.find((item) => item.centreId === centreA.id);
  const allocationB = savedKitchenOrder.lines[0].allocations.find((item) => item.centreId === centreB.id);
  assert.ok(allocationA && allocationB);
  assert.equal((await request(`/api/kitchen/allocations/${allocationA.id}`, { method: 'PATCH', cookie: ownerCookieForOperations, body: { stage: 'dispatched', quantity: 8, reason: 'Must prepare first' } })).status, 409);
  assert.equal((await request(`/api/kitchen/allocations/${allocationA.id}`, { method: 'PATCH', cookie: ownerCookieForOperations, body: { stage: 'prepared', quantity: 9, reason: 'Exceeds assignment' } })).status, 400);
  assert.equal((await post(ownerCookieForOperations, `/api/hospital-orders/${kitchenOrder.id}/fulfill`, { reason: 'Must use kitchen acceptance', lines: [{ lineId: kitchenOrder.lines[0].id, fulfilledQuantity: 20 }] })).status, 409);
  for (const [allocation, quantity] of [[allocationA, 8], [allocationB, 12]]) {
    assert.equal((await request(`/api/kitchen/allocations/${allocation.id}`, { method: 'PATCH', cookie: ownerCookieForOperations, body: { stage: 'prepared', quantity, reason: 'Preparation quantity checked' } })).status, 200);
  }
  const changedSplit = { ...assignmentPayload, lines: [{ ...assignmentPayload.lines[0], centres: [{ centreId: centreA.id, quantity: 7 }, { centreId: centreB.id, quantity: 13 }] }] };
  assert.equal((await request(`/api/kitchen/hospital-orders/${kitchenOrder.id}/assignments`, { method: 'PUT', cookie: ownerCookieForOperations, body: changedSplit })).status, 409, 'assignments lock after preparation starts');
  assert.equal((await post(ownerCookieForOperations, `/api/hospital-orders/${kitchenOrder.id}/cancel`, { reason: 'Cancellation after preparation started' })).status, 409, 'orders cannot be cancelled after kitchen work starts');
  assert.equal((await request(`/api/kitchen/allocations/${allocationA.id}`, { method: 'PATCH', cookie: ownerCookieForOperations, body: { stage: 'dispatched', quantity: 8, reason: 'Dispatched from north kitchen' } })).status, 200);
  assert.equal((await request(`/api/kitchen/allocations/${allocationB.id}`, { method: 'PATCH', cookie: ownerCookieForOperations, body: { stage: 'dispatched', quantity: 10, reason: 'Dispatched from south kitchen' } })).status, 200);
  assert.equal((await request(`/api/kitchen/allocations/${allocationA.id}`, { method: 'PATCH', cookie: ownerCookieForOperations, body: { stage: 'accepted', quantity: 7, reason: 'Seven meals accepted' } })).status, 200);
  const finalAcceptance = await request(`/api/kitchen/allocations/${allocationB.id}`, { method: 'PATCH', cookie: ownerCookieForOperations, body: { stage: 'accepted', quantity: 9, reason: 'Nine meals accepted' } });
  const finalAcceptanceBody = await readJson(finalAcceptance);
  assert.equal(finalAcceptance.status, 200);
  assert.equal(finalAcceptanceBody.orderStatus, 'fulfilled');
  const kitchenDetail = await readJson(await request(`/api/hospital-orders/${kitchenOrder.id}`, { cookie: ownerCookieForOperations }));
  assert.equal(kitchenDetail.order.status, 'fulfilled');
  assert.equal(kitchenDetail.order.lines[0].fulfilledQuantity, 16, 'fulfilled quantity is derived from centre acceptance, not the confirmed quantity');
  const fulfilledKitchenBoard = await readJson(await request('/api/kitchen/hospital-orders?serviceDate=2026-11-13&status=fulfilled', { cookie: ownerCookieForOperations }));
  const fulfilledKitchenOrder = fulfilledKitchenBoard.orders.find((order) => order.id === kitchenOrder.id);
  assert.ok(fulfilledKitchenOrder);
  assert.equal(fulfilledKitchenOrder.history.length, 8, 'assignment and three quantity stages for each centre are retained in the kitchen audit');
  const cancellableKitchenOrderResponse = await post(ownerCookieForOperations, '/api/hospital-orders', { hospitalId: hospital.id, serviceDate: '2026-11-14', mealSlot: 'lunch', lines: [{ description: 'Assigned but not started', requestedQuantity: 4 }] });
  const cancellableKitchenOrder = (await readJson(cancellableKitchenOrderResponse)).order;
  assert.equal(cancellableKitchenOrderResponse.status, 201);
  assert.equal((await post(ownerCookieForOperations, `/api/hospital-orders/${cancellableKitchenOrder.id}/confirm`, { reason: 'Confirm before cancellation test', lines: [{ lineId: cancellableKitchenOrder.lines[0].id, confirmedQuantity: 4 }] })).status, 200);
  assert.equal((await request(`/api/kitchen/hospital-orders/${cancellableKitchenOrder.id}/assignments`, { method: 'PUT', cookie: ownerCookieForOperations, body: { reason: 'Assign before cancellation test', lines: [{ lineId: cancellableKitchenOrder.lines[0].id, centres: [{ centreId: centreA.id, quantity: 4 }] }] } })).status, 200);
  const cancelledKitchen = await post(ownerCookieForOperations, `/api/hospital-orders/${cancellableKitchenOrder.id}/cancel`, { reason: 'Service cancelled before preparation' });
  const cancelledKitchenBody = await readJson(cancelledKitchen);
  assert.equal(cancelledKitchen.status, 200, cancelledKitchenBody.error);
  assert.equal(cancelledKitchenBody.kitchenAssignmentsCancelled, 1);
  assert.equal((await readJson(await request('/api/kitchen/hospital-orders?serviceDate=2026-11-14', { cookie: ownerCookieForOperations }))).orders.length, 0, 'cancelled assignments do not remain in the active kitchen queue');
  assert.equal((await request(`/api/kitchen/centres/${centreA.id}`, { method: 'PATCH', cookie: ownerCookieForOperations, body: { active: false } })).status, 200, 'a centre can be deactivated when it has no in-progress allocation');
  const orderDetail = await request(`/api/hospital-orders/${hospitalOrder.id}`, { cookie: ownerCookieForOperations });
  const orderHistory = await readJson(orderDetail);
  assert.deepEqual(orderHistory.history.map((event) => event.action), ['created', 'corrected', 'confirmed', 'corrected', 'fulfilled']);
  assert.ok(orderHistory.history.every((event) => event.actorName && event.createdAt && event.reason));
  const slotOrders = ['tea', 'breakfast', 'eveningTea', 'dinner'];
  let cancelledTeaOrder;
  for (const [index, mealSlot] of slotOrders.entries()) {
    const created = await post(ownerCookieForOperations, '/api/hospital-orders', { hospitalId: hospital.id, serviceDate: '2026-11-12', mealSlot, lines: [{ description: `${mealSlot} request`, requestedQuantity: index + 1 }] });
    const createdBody = await readJson(created);
    assert.equal(created.status, 201, createdBody.error);
    if (mealSlot === 'tea') {
      const teaOrder = createdBody.order;
      assert.equal((await post(ownerCookieForOperations, `/api/hospital-orders/${teaOrder.id}/confirm`, { reason: 'Tea quantity checked', lines: [{ lineId: teaOrder.lines[0].id, confirmedQuantity: 1 }] })).status, 200);
      assert.equal((await post(ownerCookieForOperations, `/api/hospital-orders/${teaOrder.id}/cancel`, { reason: 'Ward cancelled tea service' })).status, 200, 'confirmed orders may be cancelled before fulfilment');
      cancelledTeaOrder = teaOrder;
    }
  }
  const cancelledInvoice = await post(ownerCookieForOperations, '/api/hospital-invoices', { hospitalId: hospital.id, periodStart: '2026-11-12', periodEnd: '2026-11-12', taxRate: 0, idempotencyKey: `cancelled-invoice-${randomUUID()}`, lines: [{ orderId: cancelledTeaOrder.id, orderLineId: cancelledTeaOrder.lines[0].id, quantity: 1, unitRate: 1 }] });
  assert.equal(cancelledInvoice.status, 409, 'cancelled meal orders cannot enter billing');
  const dailyOrders = await request(`/api/hospital-orders?hospitalId=${hospital.id}&serviceDate=2026-11-12`, { cookie: ownerCookieForOperations });
  assert.deepEqual((await readJson(dailyOrders)).orders.map((order) => order.mealSlot).sort(), ['breakfast', 'dinner', 'eveningTea', 'lunch', 'tea'].sort());
  const hospitalInvoicePayload = { hospitalId: hospital.id, periodStart: '2026-11-12', periodEnd: '2026-11-12', taxRate: 0, idempotencyKey: `hospital-invoice-${randomUUID()}`, lines: [{ orderId: hospitalOrder.id, orderLineId: hospitalOrder.lines[0].id, quantity: 20, unitRate: 123.45 }] };
  const hospitalInvoiceResponse = await post(ownerCookieForOperations, '/api/hospital-invoices', hospitalInvoicePayload);
  const hospitalInvoiceBody = await readJson(hospitalInvoiceResponse);
  assert.equal(hospitalInvoiceResponse.status, 201, hospitalInvoiceBody.error);
  const hospitalInvoice = hospitalInvoiceBody.invoice;
  assert.equal(hospitalInvoice.lines[0].quantity, 20, 'invoice uses explicitly billed quantity, not confirmed quantity');
  assert.equal(hospitalInvoice.lines[0].unitRate, 123.45, 'invoice uses explicitly entered rate');
  assert.equal(hospitalInvoice.total, 2469);
  const billedCorrection = await request(`/api/hospital-orders/${hospitalOrder.id}/quantities`, { method: 'PATCH', cookie: ownerCookieForOperations, body: { reason: 'Not allowed after invoice', lines: [{ lineId: hospitalOrder.lines[0].id, requestedQuantity: 30, confirmedQuantity: 22 }] } });
  assert.equal(billedCorrection.status, 409, 'invoiced source quantities must remain stable');
  const hospitalPayment = await post(ownerCookieForOperations, '/api/hospital-payments', { accountId: bankAccount.id, amount: 800, method: 'bank', idempotencyKey: `hospital-payment-${randomUUID()}`, allocations: [{ invoiceId: hospitalInvoice.id, amount: 800 }] });
  assert.equal(hospitalPayment.status, 201);
  const hospitalInvoiceList = await request('/api/hospital-invoices', { cookie: ownerCookieForOperations });
  const savedHospitalInvoice = (await readJson(hospitalInvoiceList)).invoices.find((row) => row.id === hospitalInvoice.id);
  assert.equal(savedHospitalInvoice.paid, 800); assert.equal(savedHospitalInvoice.balance, 1669);
  const hospitalPaymentId = (await readJson(hospitalPayment)).paymentId;
  assert.equal((await post(ownerCookieForOperations, `/api/hospital-payments/${hospitalPaymentId}/reversal`, { reason: 'Incorrect test payment' })).status, 200);
  const afterHospitalReversal = await request('/api/hospital-invoices', { cookie: ownerCookieForOperations });
  assert.equal((await readJson(afterHospitalReversal)).invoices.find((row) => row.id === hospitalInvoice.id).balance, 2469);
  const precisionOrderResponse = await post(ownerCookieForOperations, '/api/hospital-orders', { hospitalId: hospital.id, serviceDate: '2026-11-13', mealSlot: 'breakfast', lines: [{ description: 'Precision test item', requestedQuantity: 3 }] });
  assert.equal(precisionOrderResponse.status, 201);
  const precisionOrder = (await readJson(precisionOrderResponse)).order;
  assert.equal((await post(ownerCookieForOperations, `/api/hospital-orders/${precisionOrder.id}/confirm`, { reason: 'Confirm precision test quantity', lines: [{ lineId: precisionOrder.lines[0].id, confirmedQuantity: 3 }] })).status, 200);
  const precisionInvoiceResponse = await post(ownerCookieForOperations, '/api/hospital-invoices', { hospitalId: hospital.id, periodStart: '2026-11-13', periodEnd: '2026-11-13', taxRate: 12.5, idempotencyKey: `hospital-precision-${randomUUID()}`, lines: [{ orderId: precisionOrder.id, orderLineId: precisionOrder.lines[0].id, quantity: 3, unitRate: 0.29 }] });
  const precisionInvoiceBody = await readJson(precisionInvoiceResponse);
  assert.equal(precisionInvoiceResponse.status, 201, precisionInvoiceBody.error);
  const precisionInvoice = precisionInvoiceBody.invoice;
  assert.equal(precisionInvoice.subtotal, 0.87, 'line extension uses integer paise');
  assert.equal(precisionInvoice.taxAmount, 0.11, 'explicit tax rate rounds precisely to paise');
  assert.equal(precisionInvoice.total, 0.98);
  const invoicedQuantityCorrection = await request(`/api/hospital-orders/${precisionOrder.id}/quantities`, { method: 'PATCH', cookie: ownerCookieForOperations, body: { reason: 'Invoiced source correction attempt', lines: [{ lineId: precisionOrder.lines[0].id, requestedQuantity: 2, confirmedQuantity: 2 }] } });
  assert.equal(invoicedQuantityCorrection.status, 409, 'invoice source quantities are immutable in order management');
  const dishExport = await request('/api/export/dishes', { cookie: ownerCookieForOperations });
  assert.equal(dishExport.status, 200); assert.match(dishExport.headers.get('content-type'), /text\/csv/);

  const purchasesPage = await request('/purchases', { cookie: ownerCookieForOperations });
  assert.equal(purchasesPage.status, 200, 'the integrated PostgreSQL purchase screen is available to staff');
  const supplierResponse = await post(ownerCookieForOperations, '/api/suppliers', { name: `API Supplier ${randomUUID().slice(0, 6)}`, phone: '9876543210' });
  assert.equal(supplierResponse.status, 201);
  const supplier = (await readJson(supplierResponse)).supplier;
  const supplierEdit = await request(`/api/suppliers/${supplier.id}`, { method: 'PATCH', cookie: ownerCookieForOperations, body: { contact: 'Updated contact' } });
  assert.equal(supplierEdit.status, 200);
  assert.equal((await readJson(supplierEdit)).supplier.contact, 'Updated contact');
  const purchasePayload = { supplierId: supplier.id, purchasedOn: '2026-11-12', idempotencyKey: `purchase-${randomUUID()}`, lines: [{ description: 'Rice', quantity: 2, unit: 'kg', unitRate: 100 }] };
  const purchaseResponse = await post(ownerCookieForOperations, '/api/purchases', purchasePayload);
  assert.equal(purchaseResponse.status, 201);
  const purchase = (await readJson(purchaseResponse)).purchase;
  assert.equal(purchase.total, 200);
  assert.equal((await post(ownerCookieForOperations, '/api/purchases', purchasePayload)).status, 200, 'purchase retry must be idempotent');

  const paymentOne = { supplierId: supplier.id, accountId: bankAccount.id, amount: 150, method: 'bank', idempotencyKey: `supplier-payment-${randomUUID()}`, allocations: [{ purchaseId: purchase.id, amount: 150 }] };
  const paymentTwo = { ...paymentOne, idempotencyKey: `supplier-payment-${randomUUID()}` };
  const concurrent = await Promise.all([post(ownerCookieForOperations, '/api/supplier-payments', paymentOne), post(ownerCookieForOperations, '/api/supplier-payments', paymentTwo)]);
  assert.deepEqual(concurrent.map((response) => response.status).sort(), [201, 409], 'purchase row locks must prevent concurrent over-allocation');
  const successful = concurrent.find((response) => response.status === 201);
  const paymentId = (await readJson(successful)).paymentId;
  const ledgerResponse = await request(`/api/suppliers/${supplier.id}`, { cookie: ownerCookieForOperations });
  assert.equal(ledgerResponse.status, 200);
  assert.equal((await readJson(ledgerResponse)).totals.outstanding, 50);

  const cashflowBeforeExpense = await readJson(await request('/api/cashbook', { cookie: ownerCookieForOperations }));
  const expensePayload = { accountId: cashAccount.id, incurredOn: '2026-11-12', category: 'Utilities', amount: 125.5, method: 'cash', idempotencyKey: `expense-${randomUUID()}`, note: 'Test expense' };
  const expenseResponse = await post(ownerCookieForOperations, '/api/expenses', expensePayload);
  assert.equal(expenseResponse.status, 201);
  const expense = (await readJson(expenseResponse)).expense;
  assert.equal((await post(ownerCookieForOperations, '/api/expenses', expensePayload)).status, 200, 'expense retry must be idempotent');
  const cashflowWithExpense = await readJson(await request('/api/cashbook', { cookie: ownerCookieForOperations }));
  assert.equal(Number(cashflowWithExpense.summary.outflow), Number(cashflowBeforeExpense.summary.outflow) + 125.5, 'posted expense contributes to Cashbook outflow');
  assert.equal((await post(ownerCookieForOperations, '/api/expenses', { ...expensePayload, idempotencyKey: `expense-${randomUUID()}`, accountId: bankAccount.id })).status, 400, 'invalid payment method to account mapping is rejected');
  assert.equal((await post(ownerCookieForOperations, `/api/expenses/${expense.id}/reversal`, { reason: 'Test expense correction' })).status, 200);
  const cashflowAfterExpenseReversal = await readJson(await request('/api/cashbook', { cookie: ownerCookieForOperations }));
  assert.equal(Number(cashflowAfterExpenseReversal.summary.outflow), Number(cashflowBeforeExpense.summary.outflow) + 125.5, 'cashflow retains the original expense as gross outflow');
  assert.equal(Number(cashflowAfterExpenseReversal.summary.inflow), Number(cashflowBeforeExpense.summary.inflow) + 125.5, 'cashflow represents the expense reversal as a separate inflow');
  const expenses = await request('/api/expenses?includeReversed=true', { cookie: ownerCookieForOperations });
  assert.ok((await readJson(expenses)).expenses.some((row) => row.id === expense.id && row.reversalReason));

  assert.equal((await request('/api/cashbook', { cookie: managerCookie })).status, 403, 'cashbook API requires its explicit view permission');
  const cashbookBefore = await request('/api/cashbook', { cookie: ownerCookieForOperations });
  const cashbookBeforeBody = await readJson(cashbookBefore);
  assert.equal(cashbookBefore.status, 200, cashbookBeforeBody.error);
  const baselineCashbookBalance = Number(cashbookBeforeBody.summary.balance);
  const cashbookPayload = { direction: 'in', accountId: cashAccount.id, category: 'Owner investment', amount: 75.25, method: 'cash', occurredOn: '2026-11-12', note: 'E2E cashbook inflow', idempotencyKey: `cashbook-${randomUUID()}` };
  const cashbookCreate = await post(ownerCookieForOperations, '/api/cashbook', cashbookPayload);
  const cashbookCreateBody = await readJson(cashbookCreate);
  assert.equal(cashbookCreate.status, 201, cashbookCreateBody.error);
  const cashbookEntry = cashbookCreateBody.entry;
  assert.equal((await post(ownerCookieForOperations, '/api/cashbook', cashbookPayload)).status, 200, 'manual cashbook retry must be idempotent');
  const cashbookAfter = await request('/api/cashbook?q=E2E%20cashbook%20inflow', { cookie: ownerCookieForOperations });
  const cashbookAfterBody = await readJson(cashbookAfter);
  assert.equal(cashbookAfter.status, 200);
  assert.equal(cashbookAfterBody.entries.length, 1, 'cashbook search should return the recorded source transaction');
  assert.equal(Number(cashbookAfterBody.summary.balance), baselineCashbookBalance + 75.25);
  const historicalCloseBeforeReversal = await readJson(await request('/api/cashbook/closing?date=2026-11-12', { cookie: ownerCookieForOperations }));
  assert.equal((await post(ownerCookieForOperations, `/api/cashbook/${cashbookEntry.id}/reversal`, { reason: 'Correct E2E cashbook entry' })).status, 200);
  const cashbookReversed = await request('/api/cashbook', { cookie: ownerCookieForOperations });
  assert.equal(Number((await readJson(cashbookReversed)).summary.balance), baselineCashbookBalance, 'a reversal offsets the original while preserving the history');
  const reversalActivity = await readJson(await request('/api/cashbook?q=Correct%20E2E%20cashbook%20entry', { cookie: ownerCookieForOperations }));
  assert.equal(reversalActivity.entries.length, 1);
  assert.equal(reversalActivity.entries[0].source, 'manual-reversal');
  assert.notEqual(reversalActivity.entries[0].date, cashbookPayload.occurredOn, 'reversal is posted on its own date, not backdated to the original');
  const historicalCloseAfterReversal = await readJson(await request('/api/cashbook/closing?date=2026-11-12', { cookie: ownerCookieForOperations }));
  assert.equal(historicalCloseAfterReversal.accounts.find((item) => item.id === cashAccount.id).closingBalance,
    historicalCloseBeforeReversal.accounts.find((item) => item.id === cashAccount.id).closingBalance,
    'a later reversal does not rewrite the original day closing balance');
  assert.equal((await request('/api/export/cashbook', { cookie: ownerCookieForOperations })).status, 200, 'cashbook CSV export is available');

  assert.equal((await post(ownerCookieForOperations, `/api/supplier-payments/${paymentId}/reversal`, { reason: 'Test supplier payment correction' })).status, 200);
  const purchaseReversal = await post(ownerCookieForOperations, `/api/purchases/${purchase.id}/reversal`, { reason: 'Test purchase correction' });
  assert.equal(purchaseReversal.status, 200, (await readJson(purchaseReversal)).error);
  const finalLedger = await request(`/api/suppliers/${supplier.id}`, { cookie: ownerCookieForOperations });
  assert.equal((await readJson(finalLedger)).totals.outstanding, 0);

  const largeBody = new ReadableStream({ start(controller) { controller.enqueue(new TextEncoder().encode(' '.repeat(1100000))); controller.close(); } });
  const tooLarge = await fetch(`${baseUrl}/api/expenses`, { method: 'POST', headers: { Cookie: ownerCookieForOperations, 'Content-Type': 'application/json' }, body: largeBody, duplex: 'half' });
  assert.equal(tooLarge.status, 413);

  console.log('Isolated HTTP workflow passed: permissions, hospital ordering and billing, split kitchen assignment/preparation/dispatch/acceptance/audit, menu publication/public read, supplier payables, cashbook accounts/transfers/closing/reversals, expenses and request-body limits.');
}

let failure;
try {
  await main();
} catch (error) {
  failure = error;
} finally {
  if (server) {
    server.closeAllConnections?.();
    await new Promise((resolveClose) => server.close(resolveClose));
  }
  if (app) await Promise.race([app.close().catch(() => {}), new Promise((resolveClose) => setTimeout(resolveClose, 5000))]);
  const cleanup = await adminPool.connect();
  try { await cleanup.query(`DROP SCHEMA IF EXISTS ${quotedSchema} CASCADE`); } finally { cleanup.release(); }
  await adminPool.end();
}
if (failure) {
  console.error(failure);
  process.exit(1);
}
process.exit(0);
