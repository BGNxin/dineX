import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { Pool } from 'pg';
import { permissionGroups } from '../lib/permissions.ts';

const configuredUrl = process.env.DINEX_SUPERADMIN_TEST_DATABASE_URL;
const databaseUrl = configuredUrl && !/YOUR_PASSWORD|<your-postgresql-password>/i.test(configuredUrl) ? configuredUrl : undefined;

test('hospital, menu, supplier payable and expense schema integration', { skip: !databaseUrl }, async (t) => {
  const url = new URL(databaseUrl);
  assert.equal(url.pathname, '/dinex_superadmin_test', 'refusing to run outside the dedicated test database');
  if (process.env.DATABASE_URL) {
    const configured = new URL(process.env.DATABASE_URL);
    assert.notEqual(`${configured.host}${configured.pathname}`, `${url.host}${url.pathname}`, 'test database must differ from the development database');
  }

  const pool = new Pool({ connectionString: databaseUrl, max: 4 });
  const schema = `business_test_${randomUUID().replaceAll('-', '')}`;
  const quotedSchema = `"${schema}"`;
  const admin = await pool.connect();
  try {
    await admin.query(`CREATE SCHEMA ${quotedSchema}`);
    await admin.query(`SET search_path TO ${quotedSchema}`);
    const schemaSql = await readFile(resolve('db/schema.sql'), 'utf8');
    await admin.query(schemaSql);
    const seed = await admin.query(`INSERT INTO dinex_users(username,display_name,role,password_hash) VALUES('testowner','Test Owner','superadmin','test-hash') RETURNING id`);
    const actorId = seed.rows[0].id;

    await t.test('catering booking migration is repeatable and bookings preserve status history', async () => {
      const migrationSql = await readFile(resolve('db/migrations/20261125_catering_bookings.sql'), 'utf8');
      await admin.query(migrationSql);
      await admin.query(migrationSql);
      const booking=await admin.query(`INSERT INTO dinex_catering_bookings(party_name,contact_name,phone,event_date,meal_slot,guest_count,idempotency_key,request_hash,created_by)
        VALUES('Integration Event','Test Contact','9876543210','2026-12-03','dinner',40,'integration-catering-key','test-hash',$1) RETURNING id`,[actorId]);
      await admin.query(`INSERT INTO dinex_catering_booking_events(booking_id,actor_user_id,action,reason,changes) VALUES($1,$2,'created','Integration booking recorded.','{"guests":40}')`,[booking.rows[0].id,actorId]);
      await assert.rejects(admin.query(`INSERT INTO dinex_catering_bookings(party_name,contact_name,phone,event_date,meal_slot,guest_count,idempotency_key,request_hash)
        VALUES('Second Event','Test Contact','9876543210','2026-12-03','dinner',40,'integration-catering-key','test-hash')`),{code:'23505'});
      await assert.rejects(admin.query(`INSERT INTO dinex_catering_bookings(party_name,contact_name,phone,event_date,meal_slot,guest_count,idempotency_key,request_hash)
        VALUES('Bad Event','Test Contact','9876543210','2026-12-03','brunch',40,'integration-catering-bad','test-hash')`),{code:'23514'});
      const persisted=await admin.query(`SELECT b.guest_count,e.action,e.actor_user_id FROM dinex_catering_bookings b JOIN dinex_catering_booking_events e ON e.booking_id=b.id WHERE b.id=$1`,[booking.rows[0].id]);
      assert.deepEqual(persisted.rows[0],{guest_count:40,action:'created',actor_user_id:actorId});
    });

    await t.test('cashbook migration is repeatable and preserves existing schema records', async () => {
      const migrationSql = await readFile(resolve('db/migrations/20261125_cashbook_accounts.sql'), 'utf8');
      await admin.query(migrationSql);
      await admin.query(migrationSql);
      const result = await admin.query(`SELECT to_regclass('dinex_cashbook_accounts') IS NOT NULL AS accounts,
        to_regclass('dinex_cashbook_transfers') IS NOT NULL AS transfers,
        (SELECT count(*)::int FROM dinex_users WHERE id=$1) AS preserved_users`, [actorId]);
      assert.deepEqual(result.rows[0], { accounts: true, transfers: true, preserved_users: 1 });
    });

    await t.test('catering commercial migration is repeatable and preserves separate quote, fulfillment, invoice and payment records', async () => {
      const migrationSql = await readFile(resolve('db/migrations/20261125_catering_commercial_workflow.sql'), 'utf8');
      await admin.query(migrationSql);
      await admin.query(migrationSql);
      const booking = await admin.query(`INSERT INTO dinex_catering_bookings(party_name,contact_name,phone,event_date,meal_slot,guest_count,idempotency_key,request_hash,created_by)
        VALUES('Commercial Test Event','Test Contact','9876543210','2026-12-04','lunch',24,'commercial-booking-key','commercial-hash',$1) RETURNING id`, [actorId]);
      const bookingId = booking.rows[0].id;
      await admin.query('INSERT INTO dinex_catering_booking_slots(booking_id,meal_slot) VALUES($1,$2),($1,$3)', [bookingId,'lunch','dinner']);
      const dish = await admin.query(`INSERT INTO dinex_dishes(name,category,unit_rate) VALUES('Canonical Catering Dish','Lunch',100) RETURNING id`);
      const quote = await admin.query(`INSERT INTO dinex_catering_quotes(booking_id,revision,status,subtotal,tax_amount,total,idempotency_key,request_hash,created_by)
        VALUES($1,1,'accepted',20,1,21,'commercial-quote-key','commercial-quote-hash',$2) RETURNING id`, [bookingId,actorId]);
      const line = await admin.query(`INSERT INTO dinex_catering_quote_lines(quote_id,line_number,dish_id,meal_slot,item_name,quantity,unit_rate,tax_amount,line_total)
        VALUES($1,1,$2,'lunch','Canonical Catering Dish',2,10,1,21) RETURNING id`, [quote.rows[0].id,dish.rows[0].id]);
      const fulfilment = await admin.query(`INSERT INTO dinex_catering_fulfillments(booking_id,quote_line_id,planned_quantity,prepared_quantity,dispatched_quantity,accepted_quantity,updated_by)
        VALUES($1,$2,2,2,1,1,$3) RETURNING id`, [bookingId,line.rows[0].id,actorId]);
      await assert.rejects(admin.query('UPDATE dinex_catering_fulfillments SET dispatched_quantity=3 WHERE id=$1',[fulfilment.rows[0].id]),{code:'23514'});
      const account = await admin.query(`INSERT INTO dinex_cashbook_accounts(name,account_type,created_by) VALUES('Catering Test Cash','cash',$1) RETURNING id`, [actorId]);
      const invoice = await admin.query(`INSERT INTO dinex_catering_invoices(booking_id,quote_id,subtotal,tax_amount,total,idempotency_key,request_hash,issued_by)
        VALUES($1,$2,10,0.5,10.5,'commercial-invoice-key','commercial-invoice-hash',$3) RETURNING id`, [bookingId,quote.rows[0].id,actorId]);
      await admin.query(`INSERT INTO dinex_catering_invoice_lines(invoice_id,quote_line_id,meal_slot,item_name,billed_quantity,unit_rate,tax_amount,line_total)
        VALUES($1,$2,'lunch','Canonical Catering Dish',1,10,0.5,10.5)`, [invoice.rows[0].id,line.rows[0].id]);
      const payment = await admin.query(`INSERT INTO dinex_catering_payments(booking_id,amount,method,account_id,occurred_on,idempotency_key,request_hash,posted_by)
        VALUES($1,5,'cash',$2,'2026-12-04','commercial-payment-key','commercial-payment-hash',$3) RETURNING id`, [bookingId,account.rows[0].id,actorId]);
      const batch = await admin.query(`INSERT INTO dinex_catering_payment_allocation_batches(payment_id,idempotency_key,request_hash,created_by) VALUES($1,'commercial-allocation-key','allocation-hash',$2) RETURNING id`, [payment.rows[0].id,actorId]);
      await admin.query(`INSERT INTO dinex_catering_payment_allocations(payment_id,invoice_id,batch_id,amount,created_by) VALUES($1,$2,$3,5,$4)`, [payment.rows[0].id,invoice.rows[0].id,batch.rows[0].id,actorId]);
      await assert.rejects(admin.query(`INSERT INTO dinex_catering_payment_allocations(payment_id,invoice_id,batch_id,amount,created_by) VALUES($1,$2,$3,0.01,$4)`, [payment.rows[0].id,invoice.rows[0].id,batch.rows[0].id,actorId]),/Payment allocations exceed|Invoice allocation exceeds/);
      await assert.rejects(admin.query('UPDATE dinex_catering_invoice_lines SET unit_rate=1 WHERE invoice_id=$1',[invoice.rows[0].id]),/append-only/);
      await admin.query(`INSERT INTO dinex_catering_financial_events(booking_id,entity_type,entity_id,actor_user_id,action,reason) VALUES($1,'invoice',$2,$3,'issued','Manual billed quantity and rate confirmed.')`, [bookingId,invoice.rows[0].id,actorId]);
      const outstanding = await admin.query(`SELECT (i.total-COALESCE(sum(a.amount) FILTER(WHERE p.status='posted'),0))::numeric AS amount FROM dinex_catering_invoices i LEFT JOIN dinex_catering_payment_allocations a ON a.invoice_id=i.id LEFT JOIN dinex_catering_payments p ON p.id=a.payment_id WHERE i.id=$1 GROUP BY i.id`,[invoice.rows[0].id]);
      assert.equal(Number(outstanding.rows[0].amount),5.5,'payment allocations reduce, but do not replace, invoice balance');
      await admin.query(`INSERT INTO dinex_catering_credit_notes(invoice_id,amount,reason,idempotency_key,request_hash,created_by) VALUES($1,5,'Agreed invoice correction','commercial-credit-key','credit-hash',$2)`,[invoice.rows[0].id,actorId]);
      await assert.rejects(admin.query(`INSERT INTO dinex_catering_credit_notes(invoice_id,amount,reason,idempotency_key,request_hash,created_by) VALUES($1,0.51,'Excess correction','commercial-credit-over-key','credit-over-hash',$2)`,[invoice.rows[0].id,actorId]),/Credit note exceeds/);
      await admin.query(`INSERT INTO dinex_catering_payment_reversals(payment_id,actor_user_id,reason) VALUES($1,$2,'Reverse test collection')`,[payment.rows[0].id,actorId]);
      await admin.query("UPDATE dinex_catering_payments SET status='reversed' WHERE id=$1",[payment.rows[0].id]);
      const retained = await admin.query(`SELECT (SELECT count(*)::int FROM dinex_catering_invoices WHERE id=$1) AS invoices,(SELECT count(*)::int FROM dinex_catering_payment_reversals WHERE payment_id=$2) AS reversals,(SELECT count(*)::int FROM dinex_catering_financial_events WHERE booking_id=$3) AS audit_events`,[invoice.rows[0].id,payment.rows[0].id,bookingId]);
      assert.deepEqual(retained.rows[0],{invoices:1,reversals:1,audit_events:1});
    });

    await t.test('catering terms, GST snapshots, refunds and centre routing migration are repeatable and guarded', async () => {
      const migrationSql = await readFile(resolve('db/migrations/20261201_catering_terms_tax_refunds_routing.sql'), 'utf8');
      await admin.query(migrationSql);
      await admin.query(migrationSql);
      const booking = await admin.query(`INSERT INTO dinex_catering_bookings(party_name,contact_name,phone,event_date,meal_slot,guest_count,venue_state_code,recipient_gstin,recipient_state_code,idempotency_key,request_hash,created_by)
        VALUES('Terms Test Event','Test Contact','9876543210',current_date+2,'lunch',10,'27','27ABCDE1234F1Z5','27','terms-booking-key','terms-hash',$1) RETURNING id`,[actorId]);
      const bookingId=booking.rows[0].id;
      await admin.query(`UPDATE dinex_catering_bookings SET status='confirmed' WHERE id=$1`,[bookingId]);
      const quote=await admin.query(`INSERT INTO dinex_catering_quotes(booking_id,revision,status,subtotal,tax_amount,total,tax_note,terms,valid_until,cancellation_terms,cancellation_fee_amount,cancellation_fee_tax_amount,idempotency_key,request_hash,created_by)
        VALUES($1,1,'accepted',100,18,118,'GST treatment confirmed','payment due in 15 days',current_date+1,'Cancellation within one day charges the agreed fee',25,4.5,'terms-quote-key','terms-quote-hash',$2) RETURNING id`,[bookingId,actorId]);
      await admin.query(`INSERT INTO dinex_catering_booking_slots(booking_id,meal_slot) VALUES($1,'lunch')`,[bookingId]);
      const dish=await admin.query(`INSERT INTO dinex_dishes(name,category,unit_rate) VALUES('GST catering line','Lunch',10) RETURNING id`);
      const line=await admin.query(`INSERT INTO dinex_catering_quote_lines(quote_id,line_number,dish_id,meal_slot,item_name,quantity,unit_rate,tax_amount,line_total,tax_treatment,sac_code,tax_rate_percent,cgst_amount,sgst_amount,igst_amount)
        VALUES($1,1,$2,'lunch','GST catering line',10,10,18,118,'taxable','996334',18,9,9,0) RETURNING id`,[quote.rows[0].id,dish.rows[0].id]);
      const fulfilment=await admin.query(`INSERT INTO dinex_catering_fulfillments(booking_id,quote_line_id,planned_quantity) VALUES($1,$2,10) RETURNING id`,[bookingId,line.rows[0].id]);
      const centre=await admin.query(`INSERT INTO dinex_kitchen_centres(name,created_by) VALUES('Terms Test Centre',$1) RETURNING id`,[actorId]);
      await admin.query(`INSERT INTO dinex_catering_fulfillment_assignments(fulfillment_id,centre_id,planned_quantity,created_by,updated_by) VALUES($1,$2,6,$3,$3)`,[fulfilment.rows[0].id,centre.rows[0].id,actorId]);
      const centreTwo=await admin.query(`INSERT INTO dinex_kitchen_centres(name,created_by) VALUES('Terms Test Centre Two',$1) RETURNING id`,[actorId]);
      await assert.rejects(admin.query(`INSERT INTO dinex_catering_fulfillment_assignments(fulfillment_id,centre_id,planned_quantity,created_by,updated_by) VALUES($1,$2,5,$3,$3)`,[fulfilment.rows[0].id,centreTwo.rows[0].id,actorId]),/Centre assignment quantities exceed/);
      const account=await admin.query(`INSERT INTO dinex_cashbook_accounts(name,account_type,bank_name,created_by) VALUES('Terms Test Bank','bank','Terms Test Bank',$1) RETURNING id`,[actorId]);
      const invoice=await admin.query(`INSERT INTO dinex_catering_invoices(booking_id,quote_id,subtotal,tax_amount,total,due_date,supply_date,idempotency_key,request_hash,issued_by)
        VALUES($1,$2,100,18,118,current_date+15,current_date+2,'terms-invoice-key','terms-invoice-hash',$3) RETURNING id`,[bookingId,quote.rows[0].id,actorId]);
      await admin.query(`INSERT INTO dinex_catering_invoice_lines(invoice_id,quote_line_id,meal_slot,item_name,billed_quantity,unit_rate,tax_amount,line_total,tax_treatment,sac_code,tax_rate_percent,cgst_amount,sgst_amount,igst_amount)
        VALUES($1,$2,'lunch','GST catering line',10,10,18,118,'taxable','996334',18,9,9,0)`,[invoice.rows[0].id,line.rows[0].id]);
      const payment=await admin.query(`INSERT INTO dinex_catering_payments(booking_id,amount,method,account_id,occurred_on,idempotency_key,request_hash,posted_by)
        VALUES($1,118,'bank',$2,current_date,'terms-payment-key','terms-payment-hash',$3) RETURNING id`,[bookingId,account.rows[0].id,actorId]);
      const batch=await admin.query(`INSERT INTO dinex_catering_payment_allocation_batches(payment_id,idempotency_key,request_hash,created_by) VALUES($1,'terms-allocation-key','terms-allocation-hash',$2) RETURNING id`,[payment.rows[0].id,actorId]);
      await admin.query(`INSERT INTO dinex_catering_payment_allocations(payment_id,invoice_id,batch_id,amount,created_by) VALUES($1,$2,$3,118,$4)`,[payment.rows[0].id,invoice.rows[0].id,batch.rows[0].id,actorId]);
      await admin.query(`INSERT INTO dinex_catering_refunds(payment_id,booking_id,invoice_id,amount,method,account_id,occurred_on,reason,idempotency_key,request_hash,actor_user_id)
        VALUES($1,$2,$3,20,'bank',$4,current_date,'Partial customer refund','terms-refund-key','terms-refund-hash',$5)`,[payment.rows[0].id,bookingId,invoice.rows[0].id,account.rows[0].id,actorId]);
      await assert.rejects(admin.query(`INSERT INTO dinex_catering_refunds(payment_id,booking_id,invoice_id,amount,method,account_id,occurred_on,reason,idempotency_key,request_hash,actor_user_id)
        VALUES($1,$2,$3,99,'bank',$4,current_date,'Refund beyond allocated amount','terms-refund-over-key','terms-refund-over-hash',$5)`,[payment.rows[0].id,bookingId,invoice.rows[0].id,account.rows[0].id,actorId]),/Refund exceeds/);
      const balance=await admin.query(`SELECT (i.total-COALESCE((SELECT sum(c.amount) FROM dinex_catering_credit_notes c WHERE c.invoice_id=i.id),0)-COALESCE((SELECT sum(a.amount) FROM dinex_catering_payment_allocations a JOIN dinex_catering_payments p ON p.id=a.payment_id WHERE a.invoice_id=i.id AND p.status='posted'),0)+COALESCE((SELECT sum(r.amount) FROM dinex_catering_refunds r WHERE r.invoice_id=i.id),0))::numeric AS outstanding FROM dinex_catering_invoices i WHERE i.id=$1`,[invoice.rows[0].id]);
      assert.equal(Number(balance.rows[0].outstanding),20);
      await assert.rejects(admin.query(`UPDATE dinex_catering_payments SET status='reversed' WHERE id=$1`,[payment.rows[0].id]),/Payments with refunds/);
      await assert.rejects(admin.query(`UPDATE dinex_business_profile SET msme_classification='micro',udyam_registration_number='UDYAM-TEST-123',default_payment_due_days=50 WHERE id=1`),{code:'23514'});
      const retained=await admin.query(`SELECT (SELECT count(*)::int FROM dinex_catering_refunds WHERE payment_id=$1) AS refunds,(SELECT count(*)::int FROM dinex_catering_fulfillment_assignments WHERE fulfillment_id=$2 AND active) AS assignments`,[payment.rows[0].id,fulfilment.rows[0].id]);
      assert.deepEqual(retained.rows[0],{refunds:1,assignments:1});
    });

    await t.test('catering invoice acceptance date migration is additive and repeatable', async () => {
      const migrationSql = await readFile(resolve('db/migrations/20261201_catering_invoice_acceptance_date.sql'), 'utf8');
      await admin.query(migrationSql);
      await admin.query(migrationSql);
      const result = await admin.query(`SELECT EXISTS(SELECT 1 FROM information_schema.columns
        WHERE table_schema=current_schema() AND table_name='dinex_catering_invoices' AND column_name='acceptance_date') AS present`);
      assert.equal(result.rows[0].present, true);
    });

    await t.test('mess customer phone identity migration is repeatable and unique across Indian formats', async () => {
      const migrationSql = await readFile(resolve('db/migrations/20261201_customer_phone_identity.sql'), 'utf8');
      await admin.query(migrationSql);
      await admin.query(migrationSql);
      const phone = `98${String(Math.floor(Math.random() * 100000000)).padStart(8, '0')}`;
      const inserted = await admin.query(`INSERT INTO dinex_mess_customers(display_name,phone)
        VALUES('Phone identity test',$1) RETURNING id,phone_normalized`, [phone]);
      assert.equal(inserted.rows[0].phone_normalized, `+91${phone}`);
      await assert.rejects(admin.query(`INSERT INTO dinex_mess_customers(display_name,phone)
        VALUES('Phone identity duplicate',$1)`, [`+91 ${phone.slice(0,5)} ${phone.slice(5)}`]), { code: '23505' });
    });

    await t.test('hospital kitchen migration is repeatable and stage constraints preserve quantity order', async () => {
      const migrationSql = await readFile(resolve('db/migrations/20261125_hospital_kitchen_operations.sql'), 'utf8');
      await admin.query(migrationSql);
      await admin.query(migrationSql);
      const hospital = await admin.query(`INSERT INTO dinex_hospitals(name,created_by) VALUES('Kitchen Test Hospital',$1) RETURNING id`, [actorId]);
      const order = await admin.query(`INSERT INTO dinex_hospital_service_orders(hospital_id,service_date,meal_slot,status,confirmed_by,confirmed_at,created_by)
        VALUES($1,'2026-11-13','lunch','confirmed',$2,now(),$2) RETURNING id`, [hospital.rows[0].id,actorId]);
      const line = await admin.query(`INSERT INTO dinex_hospital_service_order_lines(order_id,description,requested_quantity,confirmed_quantity) VALUES($1,'Rice plate',10,10) RETURNING id`, [order.rows[0].id]);
      const centre = await admin.query(`INSERT INTO dinex_kitchen_centres(name,created_by) VALUES('Kitchen Test Centre',$1) RETURNING id`, [actorId]);
      await assert.rejects(admin.query(`INSERT INTO dinex_hospital_kitchen_allocations(order_line_id,centre_id,assigned_quantity,prepared_quantity,created_by)
        VALUES($1,$2,5,6,$3)`, [line.rows[0].id,centre.rows[0].id,actorId]), { code: '23514' });
      const allocation = await admin.query(`INSERT INTO dinex_hospital_kitchen_allocations(order_line_id,centre_id,assigned_quantity,prepared_quantity,created_by)
        VALUES($1,$2,10,8,$3) RETURNING id`, [line.rows[0].id,centre.rows[0].id,actorId]);
      await assert.rejects(admin.query('UPDATE dinex_hospital_kitchen_allocations SET dispatched_quantity=9 WHERE id=$1', [allocation.rows[0].id]), { code: '23514' });
      await admin.query(`UPDATE dinex_hospital_kitchen_allocations SET dispatched_quantity=8,accepted_quantity=7 WHERE id=$1`, [allocation.rows[0].id]);
      const saved = await admin.query(`SELECT assigned_quantity,prepared_quantity,dispatched_quantity,accepted_quantity FROM dinex_hospital_kitchen_allocations WHERE id=$1`, [allocation.rows[0].id]);
      assert.deepEqual(saved.rows[0], { assigned_quantity: 10, prepared_quantity: 8, dispatched_quantity: 8, accepted_quantity: 7 });
      const cancellationMigration = await readFile(resolve('db/migrations/20261125_hospital_kitchen_cancellation.sql'), 'utf8');
      await admin.query(cancellationMigration);
      await admin.query(cancellationMigration);
      await admin.query(`INSERT INTO dinex_hospital_kitchen_events(order_id,action,reason) VALUES($1,'cancelled','Cancelled before kitchen work started.')`, [order.rows[0].id]);
    });

    await t.test('schema permission normalization preserves every known grant and explicit revocations', async () => {
      const expectedPermissions = permissionGroups.flatMap((group) => group.permissions.map(([permission]) => permission)).sort();
      const adminUser = await admin.query(`INSERT INTO dinex_users(username,display_name,role,password_hash,permissions)
        VALUES('restricted-admin','Restricted Admin','admin','test-hash',$1) RETURNING id`, [expectedPermissions]);
      await admin.query(schemaSql);
      const normalized = await admin.query('SELECT permissions FROM dinex_users WHERE id=$1', [adminUser.rows[0].id]);
      assert.deepEqual(normalized.rows[0].permissions, expectedPermissions);
      await admin.query(`UPDATE dinex_users SET permissions='{}' WHERE id=$1`, [adminUser.rows[0].id]);
      await admin.query(schemaSql);
      const persisted = await admin.query('SELECT permissions FROM dinex_users WHERE id=$1', [adminUser.rows[0].id]);
      assert.deepEqual(persisted.rows[0].permissions, []);
    });

    await t.test('weekly menu entries provide the same date-based dishes to public and staff reads', async () => {
      const dish = await admin.query(`INSERT INTO dinex_dishes(name,category,unit_rate) VALUES('Thursday dal','Lunch',75) RETURNING id`);
      const menu = await admin.query(`INSERT INTO dinex_weekly_menus(week_start,created_by) VALUES('2026-11-09',$1) RETURNING id`, [actorId]);
      await admin.query(`INSERT INTO dinex_weekly_menu_items(weekly_menu_id,weekday,meal_slot,dish_id,available,is_special) VALUES($1,4,'lunch',$2,true,true)`, [menu.rows[0].id,dish.rows[0].id]);
      await admin.query(`UPDATE dinex_weekly_menus SET status='published',published_at=now(),published_by=$2 WHERE id=$1`, [menu.rows[0].id,actorId]);
      const publicRead = await admin.query(`SELECT d.name,i.is_special FROM dinex_weekly_menus m JOIN dinex_weekly_menu_items i ON i.weekly_menu_id=m.id JOIN dinex_dishes d ON d.id=i.dish_id
        WHERE m.week_start='2026-11-09' AND m.status='published' AND i.weekday=4 AND i.meal_slot='lunch' AND i.available AND d.active`);
      assert.deepEqual(publicRead.rows,[{name:'Thursday dal',is_special:true}]);
      const secondDish = await admin.query(`INSERT INTO dinex_dishes(name,category) VALUES('Thursday special side','Lunch') RETURNING id`);
      await assert.rejects(admin.query(`INSERT INTO dinex_weekly_menu_items(weekly_menu_id,weekday,meal_slot,dish_id,is_special) VALUES($1,4,'dinner',$2,true)`,[menu.rows[0].id,secondDish.rows[0].id]),{code:'23505'});
      const competingDraft = await admin.query(`INSERT INTO dinex_weekly_menus(week_start,created_by) VALUES('2026-11-09',$1) RETURNING id`,[actorId]);
      await assert.rejects(admin.query(`UPDATE dinex_weekly_menus SET status='published',published_at=now(),published_by=$2 WHERE id=$1`,[competingDraft.rows[0].id,actorId]), { code:'23505' });
    });

    await t.test('hospital meal slot order persists separate requested and confirmed counts with audit history', async () => {
      const hospital = await admin.query(`INSERT INTO dinex_hospitals(name,created_by) VALUES('Test Hospital',$1) RETURNING id`,[actorId]);
      const order = await admin.query(`INSERT INTO dinex_hospital_service_orders(hospital_id,service_date,meal_slot,created_by) VALUES($1,'2026-11-12','lunch',$2) RETURNING id`,[hospital.rows[0].id,actorId]);
      const line = await admin.query(`INSERT INTO dinex_hospital_service_order_lines(order_id,description,requested_quantity) VALUES($1,'Rice plate',30) RETURNING id`,[order.rows[0].id]);
      await admin.query('UPDATE dinex_hospital_service_order_lines SET confirmed_quantity=25 WHERE id=$1',[line.rows[0].id]);
      await admin.query(`UPDATE dinex_hospital_service_orders SET status='confirmed',confirmed_by=$2,confirmed_at=now() WHERE id=$1`,[order.rows[0].id,actorId]);
      await admin.query(`INSERT INTO dinex_hospital_order_events(order_id,actor_user_id,event_type,reason) VALUES($1,$2,'confirmed','Daily count confirmed.')`,[order.rows[0].id,actorId]);
      const saved = await admin.query(`SELECT o.status,l.requested_quantity,l.confirmed_quantity,(SELECT count(*)::int FROM dinex_hospital_order_events e WHERE e.order_id=o.id) AS events
        FROM dinex_hospital_service_orders o JOIN dinex_hospital_service_order_lines l ON l.order_id=o.id WHERE o.id=$1`,[order.rows[0].id]);
      assert.deepEqual(saved.rows[0],{status:'confirmed',requested_quantity:30,confirmed_quantity:25,events:1});
      await assert.rejects(admin.query(`INSERT INTO dinex_hospital_service_orders(hospital_id,service_date,meal_slot) VALUES($1,'2026-11-12','lunch')`,[hospital.rows[0].id]),{code:'23505'});
      await admin.query(`UPDATE dinex_hospital_service_order_lines SET fulfilled_quantity=21 WHERE id=$1`,[line.rows[0].id]);
      await admin.query(`UPDATE dinex_hospital_service_orders SET status='fulfilled',fulfilled_by=$2,fulfilled_at=now() WHERE id=$1`,[order.rows[0].id,actorId]);
      await admin.query(`INSERT INTO dinex_hospital_order_events(order_id,actor_user_id,event_type,reason,changes) VALUES($1,$2,'fulfilled','Delivery quantity recorded.',$3::jsonb)`,[order.rows[0].id,actorId,JSON.stringify({ fulfilledQuantity:21 })]);
      await admin.query(schemaSql);
      const fulfilled = await admin.query(`SELECT o.status,l.requested_quantity,l.confirmed_quantity,l.fulfilled_quantity,
        o.fulfilled_by IS NOT NULL AS has_actor,o.fulfilled_at IS NOT NULL AS has_time,
        (SELECT count(*)::int FROM dinex_hospital_order_events e WHERE e.order_id=o.id AND e.event_type='fulfilled') AS fulfillment_events
        FROM dinex_hospital_service_orders o JOIN dinex_hospital_service_order_lines l ON l.order_id=o.id WHERE o.id=$1`,[order.rows[0].id]);
      assert.deepEqual(fulfilled.rows[0],{status:'fulfilled',requested_quantity:30,confirmed_quantity:25,fulfilled_quantity:21,has_actor:true,has_time:true,fulfillment_events:1});
    });

    await t.test('supplier payment allocation reduces outstanding and reversal restores it without deleting history', async () => {
      const supplier = await admin.query(`INSERT INTO dinex_suppliers(name,created_by) VALUES('Test Supplier',$1) RETURNING id`,[actorId]);
      const purchase = await admin.query(`INSERT INTO dinex_supplier_purchases(supplier_id,purchased_on,subtotal,idempotency_key,request_hash,created_by) VALUES($1,'2026-11-12',200,'purchase-test-1','hash',$2) RETURNING id`,[supplier.rows[0].id,actorId]);
      await admin.query(`INSERT INTO dinex_supplier_purchase_lines(purchase_id,description,quantity,unit,unit_rate,line_total) VALUES($1,'Flour',2,'kg',100,200)`,[purchase.rows[0].id]);
      const payment = await admin.query(`INSERT INTO dinex_supplier_payments(supplier_id,amount,method,idempotency_key,request_hash,posted_by) VALUES($1,50,'cash','supplier-payment-1','hash',$2) RETURNING id`,[supplier.rows[0].id,actorId]);
      await admin.query(`INSERT INTO dinex_supplier_payment_allocations(payment_id,purchase_id,amount) VALUES($1,$2,50)`,[payment.rows[0].id,purchase.rows[0].id]);
      const paidBalance = await admin.query(`SELECT p.subtotal-COALESCE(sum(a.amount) FILTER(WHERE sp.status='posted'),0) AS due FROM dinex_supplier_purchases p LEFT JOIN dinex_supplier_payment_allocations a ON a.purchase_id=p.id LEFT JOIN dinex_supplier_payments sp ON sp.id=a.payment_id WHERE p.id=$1 GROUP BY p.id`,[purchase.rows[0].id]);
      assert.equal(Number(paidBalance.rows[0].due),150);
      await admin.query(`INSERT INTO dinex_supplier_payment_reversals(payment_id,actor_user_id,reason) VALUES($1,$2,'Duplicate supplier transfer')`,[payment.rows[0].id,actorId]);
      await admin.query(`UPDATE dinex_supplier_payments SET status='reversed' WHERE id=$1`,[payment.rows[0].id]);
      const restored = await admin.query(`SELECT p.subtotal-COALESCE(sum(a.amount) FILTER(WHERE sp.status='posted'),0) AS due FROM dinex_supplier_purchases p LEFT JOIN dinex_supplier_payment_allocations a ON a.purchase_id=p.id LEFT JOIN dinex_supplier_payments sp ON sp.id=a.payment_id WHERE p.id=$1 GROUP BY p.id`,[purchase.rows[0].id]);
      assert.equal(Number(restored.rows[0].due),200);
      assert.equal((await admin.query('SELECT count(*)::int AS count FROM dinex_supplier_payment_reversals WHERE payment_id=$1',[payment.rows[0].id])).rows[0].count,1);
    });

    await t.test('expense reversal keeps the original posted expense and records its correction', async () => {
      const expense = await admin.query(`INSERT INTO dinex_expenses(incurred_on,category,amount,method,idempotency_key,request_hash,actor_user_id) VALUES('2026-11-12','Utilities',125,'cash','expense-test-1','hash',$1) RETURNING id`,[actorId]);
      await admin.query(`INSERT INTO dinex_expense_reversals(expense_id,actor_user_id,reason) VALUES($1,$2,'Wrong category entry')`,[expense.rows[0].id,actorId]);
      const records=await admin.query(`SELECT (SELECT count(*)::int FROM dinex_expenses WHERE id=$1) AS original_count,(SELECT count(*)::int FROM dinex_expense_reversals WHERE expense_id=$1) AS reversal_count`,[expense.rows[0].id]);
      assert.deepEqual(records.rows[0],{original_count:1,reversal_count:1});
    });
  } finally {
    await admin.query(`DROP SCHEMA IF EXISTS ${quotedSchema} CASCADE`).catch(()=>{});
    admin.release();
    await pool.end();
  }
});
