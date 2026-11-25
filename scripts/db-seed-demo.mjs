import { createHash } from 'node:crypto';
import { Pool } from 'pg';

const connection = process.env.DATABASE_URL;
if (!connection) throw new Error('DATABASE_URL is required.');
if (process.env.NODE_ENV === 'production' || process.env.DINEX_ALLOW_DEMO_SEED !== 'true') {
  throw new Error('Demo seeding is disabled. Set DINEX_ALLOW_DEMO_SEED=true only in local development.');
}

const target = new URL(connection);
if (!['localhost', '127.0.0.1', '::1'].includes(target.hostname) || target.pathname !== '/dinex' || (target.port || '5432') !== '5433') {
  throw new Error('Demo seed is restricted to the local dinex database on port 5433.');
}

const pool = new Pool({ connectionString: connection, max: 1 });
const hash = (value) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const roundPaise = (value) => Math.round(value * 100) / 100;
const addDays = (date, days) => {
  const result = new Date(`${date}T00:00:00Z`);
  result.setUTCDate(result.getUTCDate() + days);
  return result.toISOString().slice(0, 10);
};
const dateForOffset = (today, offset) => addDays(today, offset);

async function getOrCreate(client, table, column, value, insertSql, params) {
  const existing = await client.query(`SELECT id FROM ${table} WHERE ${column}=$1 LIMIT 1`, [value]);
  if (existing.rows[0]) return existing.rows[0].id;
  const inserted = await client.query(insertSql, params);
  return inserted.rows[0].id;
}

try {
  const client = await pool.connect();
  try {
    const identity = await client.query('SELECT current_database() AS db,inet_server_addr()::text AS address,inet_server_port() AS port');
    if (identity.rows[0].db !== 'dinex' || Number(identity.rows[0].port) !== 5433 || !['127.0.0.1/32', '::1/128', null].includes(identity.rows[0].address)) {
      throw new Error('Connected database is not local development DINEX.');
    }

    await client.query('BEGIN');
    await client.query("SELECT pg_advisory_xact_lock(hashtextextended('dinex-local-demo-seed-v2',0))");
    const actor = (await client.query("SELECT id FROM dinex_users WHERE role='superadmin' AND active=true AND deleted_at IS NULL ORDER BY created_at LIMIT 1")).rows[0];
    if (!actor) throw new Error('Create the local Super Admin account before seeding demo operations.');
    const today = (await client.query('SELECT CURRENT_DATE::text AS today')).rows[0].today;
    const monday = addDays(today, -(new Date(`${today}T00:00:00Z`).getUTCDay() + 6) % 7);
    async function demoAccount(name, type, bankName, suffix, openingBalance) {
      const existing = await client.query('SELECT id FROM dinex_cashbook_accounts WHERE name=$1', [name]);
      if (existing.rows[0]) return existing.rows[0].id;
      const account = (await client.query(`INSERT INTO dinex_cashbook_accounts(name,account_type,bank_name,account_suffix,opening_balance,opening_direction,opening_date,created_by)
        VALUES($1,$2,$3,$4,$5,'in',$6,$7) RETURNING id`, [name, type, bankName, suffix, openingBalance, today, actor.id])).rows[0];
      await client.query(`INSERT INTO dinex_cashbook_account_events(account_id,actor_user_id,action,changes) VALUES($1,$2,'created',$3::jsonb)`, [account.id, actor.id, JSON.stringify({ name, accountType: type, openingBalance, openingDate: today, demo: true })]);
      return account.id;
    }
    const cashAccountId = await demoAccount('Demo Counter Cash', 'cash', null, null, 10000);
    const bankAccountId = await demoAccount('Demo Operating Bank', 'bank', 'Demo Local Bank', '4321', 50000);

    const hospitalInputs = [
      ['Demo Sunrise Multispeciality Hospital', 'DEMO CONTACT', 'Pune'],
      ['Demo Riverbend Medical Centre', 'DEMO CONTACT', 'Pimpri'],
    ];
    const hospitals = [];
    for (const [name, contact, location] of hospitalInputs) {
      const hospitalId = await getOrCreate(client, 'dinex_hospitals', 'name', name,
        'INSERT INTO dinex_hospitals(name,contact,location,created_by) VALUES($1,$2,$3,$4) RETURNING id',
        [name, contact, location, actor.id]);
      hospitals.push({ id: hospitalId, name });
    }

    const dishInputs = [
      ['Demo Masala Chai', 'मसाला चहा', 'Tea', 18],
      ['Demo Biscuit Pack', 'बिस्किटे', 'Tea', 12],
      ['Demo Vegetable Poha', 'भाजी पोहे', 'Breakfast', 45],
      ['Demo Idli Sambhar', 'इडली सांभर', 'Breakfast', 55],
      ['Demo Paneer Butter Masala', 'पनीर बटर मसाला', 'Lunch', 120],
      ['Demo Jeera Rice', 'जीरा राइस', 'Lunch', 60],
      ['Demo Veg Thali', 'भाजी थाळी', 'Lunch', 140],
      ['Demo Evening Tea', 'सायंकाळचा चहा', 'Evening Tea', 18],
      ['Demo Vegetable Upma', 'भाजी उपमा', 'Evening Tea', 42],
      ['Demo Chapati (2 pcs)', 'चपाती', 'Dinner', 30],
      ['Demo Mixed Vegetable', 'मिक्स भाजी', 'Dinner', 95],
      ['Demo Dal Rice', 'डाळ भात', 'Dinner', 90],
    ];
    const dishes = new Map();
    for (const [name, localName, category, unitRate] of dishInputs) {
      const dishId = await getOrCreate(client, 'dinex_dishes', 'name', name,
        'INSERT INTO dinex_dishes(name,local_name,category,unit_rate,created_by) VALUES($1,$2,$3,$4,$5) RETURNING id',
        [name, localName, category, unitRate, actor.id]);
      dishes.set(name, { id: dishId, name, unitRate });
    }

    let menu = (await client.query("SELECT id FROM dinex_weekly_menus WHERE week_start=$1 AND status='published'", [monday])).rows[0];
    let seedPublishedMenu = true;
    if (menu) {
      const existingRealDishes = await client.query(`SELECT count(*)::int AS count FROM dinex_weekly_menu_items i
        JOIN dinex_dishes d ON d.id=i.dish_id WHERE i.weekly_menu_id=$1 AND d.name NOT ILIKE 'Demo %'`, [menu.id]);
      seedPublishedMenu = existingRealDishes.rows[0].count === 0;
    }
    if (!menu) {
      menu = (await client.query(`INSERT INTO dinex_weekly_menus(week_start,status,published_at,created_by,published_by)
        VALUES($1,'published',now(),$2,$2) RETURNING id`, [monday, actor.id])).rows[0];
      await client.query("INSERT INTO dinex_weekly_menu_events(weekly_menu_id,actor_user_id,action,reason,changes) VALUES($1,$2,'created','Local demo fixture: seeded weekly schedule.',jsonb_build_object('weekStart',$3::text))", [menu.id, actor.id, monday]);
      await client.query("INSERT INTO dinex_weekly_menu_events(weekly_menu_id,actor_user_id,action,reason,changes) VALUES($1,$2,'published','Local demo fixture: published weekly schedule.',jsonb_build_object('weekStart',$3::text))", [menu.id, actor.id, monday]);
    }

    const menuBySlot = {
      tea: ['Demo Masala Chai', 'Demo Biscuit Pack'],
      breakfast: ['Demo Vegetable Poha', 'Demo Idli Sambhar'],
      lunch: ['Demo Paneer Butter Masala', 'Demo Jeera Rice', 'Demo Veg Thali'],
      eveningTea: ['Demo Evening Tea', 'Demo Vegetable Upma'],
      dinner: ['Demo Chapati (2 pcs)', 'Demo Mixed Vegetable', 'Demo Dal Rice'],
    };
    const mealSlots = ['tea', 'breakfast', 'lunch', 'eveningTea', 'dinner'];
    if (seedPublishedMenu) {
      for (let weekday = 1; weekday <= 7; weekday += 1) {
        for (const mealSlot of mealSlots) {
          for (const dishName of menuBySlot[mealSlot]) {
            const isSpecial = mealSlot === 'lunch' && dishName === 'Demo Paneer Butter Masala';
            await client.query(`INSERT INTO dinex_weekly_menu_items(weekly_menu_id,weekday,meal_slot,dish_id,available,is_special)
              VALUES($1,$2,$3,$4,true,$5) ON CONFLICT(weekly_menu_id,weekday,meal_slot,dish_id) DO NOTHING`,
            [menu.id, weekday, mealSlot, dishes.get(dishName).id, isSpecial]);
          }
        }
      }
    }

    const dishForSlot = {
      tea: 'Demo Masala Chai', breakfast: 'Demo Vegetable Poha', lunch: 'Demo Veg Thali',
      eveningTea: 'Demo Evening Tea', dinner: 'Demo Dal Rice',
    };
    const ordersByHospitalDay = new Map();
    for (let hospitalIndex = 0; hospitalIndex < hospitals.length; hospitalIndex += 1) {
      const hospital = hospitals[hospitalIndex];
      for (const [dayOffset, status] of [[-1, 'fulfilled'], [0, 'confirmed'], [1, 'draft']]) {
        const serviceDate = dateForOffset(today, dayOffset);
        const ordersBySlot = new Map();
        for (let slotIndex = 0; slotIndex < mealSlots.length; slotIndex += 1) {
          const mealSlot = mealSlots[slotIndex];
          let order = (await client.query(`SELECT id FROM dinex_hospital_service_orders WHERE hospital_id=$1 AND service_date=$2 AND meal_slot=$3`, [hospital.id, serviceDate, mealSlot])).rows[0];
          if (!order) {
            order = (await client.query(`INSERT INTO dinex_hospital_service_orders(hospital_id,service_date,meal_slot,status,note,created_by,confirmed_by,confirmed_at,fulfilled_by,fulfilled_at)
              VALUES($1,$2,$3,$4,'Local demo fixture: generated for workflow verification.',$5,$6,CASE WHEN $4 IN ('confirmed','fulfilled') THEN now() END,$7,CASE WHEN $4='fulfilled' THEN now() END) RETURNING id`,
            [hospital.id, serviceDate, mealSlot, status, actor.id, status === 'draft' ? null : actor.id, status === 'fulfilled' ? actor.id : null])).rows[0];
            const requested = 42 + hospitalIndex * 7 + slotIndex * 3;
            const confirmed = status === 'draft' ? null : requested - 2;
            const fulfilled = status === 'fulfilled' ? confirmed - 1 : null;
            const dish = dishes.get(dishForSlot[mealSlot]);
            const line = (await client.query(`INSERT INTO dinex_hospital_service_order_lines(order_id,dish_id,description,requested_quantity,confirmed_quantity,fulfilled_quantity)
              VALUES($1,$2,$3,$4,$5,$6) RETURNING id`, [order.id, dish.id, dish.name, requested, confirmed, fulfilled])).rows[0];
            await client.query("INSERT INTO dinex_hospital_order_events(order_id,actor_user_id,event_type,reason,changes) VALUES($1,$2,'created','Local demo fixture: requested meal quantities.',jsonb_build_object('lineId',$3::text,'requestedQuantity',$4::int))", [order.id, actor.id, line.id, requested]);
            if (status !== 'draft') {
              await client.query("INSERT INTO dinex_hospital_order_events(order_id,actor_user_id,event_type,reason,changes) VALUES($1,$2,'confirmed','Local demo fixture: staff confirmed meal quantities.',jsonb_build_object('lineId',$3::text,'confirmedQuantity',$4::int))", [order.id, actor.id, line.id, confirmed]);
            }
            if (status === 'fulfilled') {
              await client.query("INSERT INTO dinex_hospital_order_events(order_id,actor_user_id,event_type,reason,changes) VALUES($1,$2,'fulfilled','Local demo fixture: staff recorded delivered quantities.',jsonb_build_object('lineId',$3::text,'fulfilledQuantity',$4::int))", [order.id, actor.id, line.id, fulfilled]);
            }
            order.lineId = line.id;
            order.confirmedQuantity = confirmed;
            order.fulfilledQuantity = fulfilled;
          }
          ordersBySlot.set(mealSlot, order);
        }
        ordersByHospitalDay.set(`${hospital.id}:${serviceDate}`, ordersBySlot);
      }
    }

    const primaryHospital = hospitals[0];
    const hospitalInvoiceDate = dateForOffset(today, -1);
    const hospitalOrders = ordersByHospitalDay.get(`${primaryHospital.id}:${hospitalInvoiceDate}`);
    const hospitalLines = [];
    const hospitalRates = { tea: 18, breakfast: 45, lunch: 140, eveningTea: 18, dinner: 90 };
    let hospitalSubtotal = 0;
    for (const mealSlot of mealSlots) {
      const order = hospitalOrders.get(mealSlot);
      const orderLine = (await client.query('SELECT id,description,fulfilled_quantity FROM dinex_hospital_service_order_lines WHERE order_id=$1 ORDER BY id LIMIT 1', [order.id])).rows[0];
      const quantity = Number(orderLine.fulfilled_quantity);
      const rate = hospitalRates[mealSlot];
      const lineTotal = roundPaise(quantity * rate);
      hospitalSubtotal += lineTotal;
      hospitalLines.push({ orderId: order.id, orderLineId: orderLine.id, mealSlot, description: orderLine.description, quantity, rate, lineTotal });
    }
    const hospitalInvoiceKey = `demo:hospital-invoice:${primaryHospital.id}:${hospitalInvoiceDate}`;
    const hospitalInvoiceHash = hash({ hospitalId: primaryHospital.id, date: hospitalInvoiceDate, lines: hospitalLines, taxRate: 0 });
    let hospitalInvoice = (await client.query('SELECT id,total FROM dinex_hospital_invoices WHERE idempotency_key=$1', [hospitalInvoiceKey])).rows[0];
    if (!hospitalInvoice) {
      hospitalInvoice = (await client.query(`INSERT INTO dinex_hospital_invoices(hospital_id,period_start,period_end,subtotal,tax_rate,tax_amount,total,idempotency_key,request_hash,created_by)
        VALUES($1,$2,$2,$3,0,0,$3,$4,$5,$6) RETURNING id,total`,
      [primaryHospital.id, hospitalInvoiceDate, roundPaise(hospitalSubtotal), hospitalInvoiceKey, hospitalInvoiceHash, actor.id])).rows[0];
      for (const line of hospitalLines) {
        await client.query(`INSERT INTO dinex_hospital_invoice_lines(invoice_id,hospital_order_id,hospital_order_line_id,service_date,meal_slot,description,billed_quantity,unit_rate,line_total)
          VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) ON CONFLICT(hospital_order_line_id) DO NOTHING`,
        [hospitalInvoice.id, line.orderId, line.orderLineId, hospitalInvoiceDate, line.mealSlot, line.description, line.quantity, line.rate, line.lineTotal]);
      }
    }
    const hospitalReceiptKey = `demo:hospital-payment:${primaryHospital.id}:${hospitalInvoiceDate}`;
    const hospitalReceiptAmount = roundPaise(Number(hospitalInvoice.total) * 0.35);
    const hospitalPayment = (await client.query(`INSERT INTO dinex_hospital_payments(hospital_id,amount,method,account_id,reference,idempotency_key,request_hash,posted_by)
      VALUES($1,$2,'upi',$3,'DEMO-HOSPITAL-RECEIPT-001',$4,$5,$6) ON CONFLICT(idempotency_key) DO UPDATE SET account_id=EXCLUDED.account_id RETURNING id`,
    [primaryHospital.id, hospitalReceiptAmount, bankAccountId, hospitalReceiptKey, hash({ invoice: hospitalInvoice.id, amount: hospitalReceiptAmount, method: 'upi' }), actor.id])).rows[0];
    await client.query('INSERT INTO dinex_hospital_payment_allocations(payment_id,invoice_id,amount) VALUES($1,$2,$3) ON CONFLICT(payment_id,invoice_id) DO NOTHING', [hospitalPayment.id, hospitalInvoice.id, hospitalReceiptAmount]);

    const customerInputs = [
      ['Demo Asha Kulkarni', null],
      ['Demo Nilesh Patil', null],
      ['Demo Meera Joshi', null],
    ];
    const customers = new Map();
    for (const [name, phone] of customerInputs) {
      const customerId = await getOrCreate(client, 'dinex_mess_customers', 'display_name', name,
        'INSERT INTO dinex_mess_customers(display_name,phone) VALUES($1,$2) RETURNING id', [name, phone]);
      customers.set(name, customerId);
    }

    const orderSpecs = [
      { key: 'asha-breakfast', customer: 'Demo Asha Kulkarni', day: 0, meal: 'breakfast', status: 'Accepted', source: 'staff', lines: [['Demo Vegetable Poha', 2], ['Demo Masala Chai', 1]] },
      { key: 'nilesh-lunch', customer: 'Demo Nilesh Patil', day: 0, meal: 'lunch', status: 'Delivered', source: 'provider', lines: [['Demo Paneer Butter Masala', 1], ['Demo Jeera Rice', 1]] },
      { key: 'meera-dinner', customer: 'Demo Meera Joshi', day: 1, meal: 'dinner', status: 'New', source: 'staff', lines: [['Demo Chapati (2 pcs)', 1], ['Demo Mixed Vegetable', 1]] },
    ];
    const createdOrders = new Map();
    for (const spec of orderSpecs) {
      const customerId = customers.get(spec.customer);
      const serviceDate = dateForOffset(today, spec.day);
      let order = spec.source === 'provider'
        ? (await client.query('SELECT id FROM dinex_individual_orders WHERE provider=$1 AND provider_order_id=$2', ['DemoProvider', `DEMO-${spec.key.toUpperCase()}`])).rows[0]
        : (await client.query('SELECT id FROM dinex_individual_orders WHERE customer_id=$1 AND service_date=$2 AND meal_slot=$3 AND source=$4 AND customer_name_snapshot=$5', [customerId, serviceDate, spec.meal, spec.source, spec.customer])).rows[0];
      if (!order) {
        let subtotal = 0;
        const lines = spec.lines.map(([dishName, quantity]) => {
          const dish = dishes.get(dishName);
          const lineTotal = roundPaise(dish.unitRate * quantity);
          subtotal += lineTotal;
          return { ...dish, quantity, lineTotal };
        });
        order = (await client.query(`INSERT INTO dinex_individual_orders(customer_id,customer_name_snapshot,customer_phone_snapshot,source,provider,provider_order_id,provider_customer_ref,service_date,meal_slot,status,subtotal,created_by)
          VALUES($1,$2,NULL,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING id`,
        [customerId, spec.customer, spec.source, spec.source === 'provider' ? 'DemoProvider' : null,
          spec.source === 'provider' ? `DEMO-${spec.key.toUpperCase()}` : null,
          spec.source === 'provider' ? `DEMO-CUSTOMER-${customerId}` : null, serviceDate, spec.meal, spec.status, roundPaise(subtotal), actor.id])).rows[0];
        for (const line of lines) await client.query(`INSERT INTO dinex_individual_order_lines(order_id,dish_id,description,quantity,unit_rate,line_total)
          VALUES($1,$2,$3,$4,$5,$6)`, [order.id, line.id, line.name, line.quantity, line.unitRate, line.lineTotal]);
        await client.query(`INSERT INTO dinex_individual_order_status_history(order_id,from_status,to_status,actor_user_id,source,event_type,reason)
          VALUES($1,NULL,$2,$3,$4,'created','Local demo fixture: created for workflow verification.')`, [order.id, spec.status, actor.id, spec.source]);
      }
      createdOrders.set(spec.key, order.id);
    }

    const individualInvoiceSpecs = [
      { key: 'asha-breakfast', discount: 0, taxRate: 0, method: 'credit', receiptFraction: 0.4 },
      { key: 'nilesh-lunch', discount: 0, taxRate: 0, method: 'credit', receiptFraction: 1 },
    ];
    for (const spec of individualInvoiceSpecs) {
      const orderId = createdOrders.get(spec.key);
      const snapshot = (await client.query('SELECT subtotal FROM dinex_individual_orders WHERE id=$1', [orderId])).rows[0];
      const subtotal = Number(snapshot.subtotal);
      const total = roundPaise(subtotal * (1 + spec.taxRate / 100) - spec.discount);
      const invoice = (await client.query(`INSERT INTO dinex_individual_order_invoices(order_id,subtotal,discount_amount,tax_rate,tax_amount,total,amount_paid,payment_method,created_by)
        VALUES($1,$2,$3,$4,$5,$6,0,$7,$8) ON CONFLICT(order_id) DO UPDATE SET order_id=EXCLUDED.order_id RETURNING id,total`,
      [orderId, subtotal, spec.discount, spec.taxRate, roundPaise(total - subtotal + spec.discount), total, spec.method, actor.id])).rows[0];
      const paymentAmount = roundPaise(Number(invoice.total) * spec.receiptFraction);
      const paymentKey = `demo:individual-payment:${spec.key}`;
      const payment = (await client.query(`INSERT INTO dinex_individual_payments(amount,method,source,status,customer_id,account_id,reference,note,idempotency_key,request_hash,posted_by)
        SELECT $1,'upi','staff','posted',o.customer_id,$2,$3,$4,$5,$6,$7 FROM dinex_individual_orders o WHERE o.id=$8
        ON CONFLICT(idempotency_key) DO UPDATE SET account_id=EXCLUDED.account_id RETURNING id`,
      [paymentAmount, bankAccountId, `DEMO-RECEIPT-${spec.key.toUpperCase()}`, 'Local demo fixture: customer collection.', paymentKey, hash({ invoiceId: invoice.id, amount: paymentAmount, method: 'upi' }), actor.id, orderId])).rows[0];
      const batchKey = `demo:allocation:${spec.key}`;
      const batch = (await client.query(`INSERT INTO dinex_individual_payment_allocation_batches(payment_id,idempotency_key,request_hash,actor_user_id)
        VALUES($1,$2,$3,$4) ON CONFLICT(idempotency_key) DO UPDATE SET idempotency_key=EXCLUDED.idempotency_key RETURNING id`,
      [payment.id, batchKey, hash({ paymentId: payment.id, invoiceId: invoice.id, amount: paymentAmount }), actor.id])).rows[0];
      const existingAllocation = await client.query('SELECT id FROM dinex_individual_payment_allocations WHERE payment_id=$1 AND invoice_id=$2 AND allocation_batch_id=$3', [payment.id, invoice.id, batch.id]);
      if (!existingAllocation.rows[0]) {
        await client.query(`INSERT INTO dinex_individual_payment_allocations(payment_id,invoice_id,allocation_batch_id,amount)
          VALUES($1,$2,$3,$4)`, [payment.id, invoice.id, batch.id, paymentAmount]);
      }
    }

    const supplierInputs = [
      ['Demo Sahyadri Produce Market', 'Local market supplier', 'DEMO ONLY'],
      ['Demo Annapurna Dairy', 'Local dairy supplier', 'DEMO ONLY'],
    ];
    const suppliers = new Map();
    for (const [name, contact, phone] of supplierInputs) {
      const supplierId = await getOrCreate(client, 'dinex_suppliers', 'name', name,
        'INSERT INTO dinex_suppliers(name,contact,phone,created_by) VALUES($1,$2,$3,$4) RETURNING id', [name, contact, phone, actor.id]);
      suppliers.set(name, supplierId);
    }
    const purchaseSpecs = [
      { key: 'produce', supplier: 'Demo Sahyadri Produce Market', lines: [['Onions', 20, 'kg', 38], ['Tomatoes', 12, 'kg', 44]], receiptFraction: 0.4 },
      { key: 'dairy', supplier: 'Demo Annapurna Dairy', lines: [['Milk', 30, 'litre', 58], ['Curd', 10, 'kg', 82]], receiptFraction: 1 },
    ];
    for (const spec of purchaseSpecs) {
      const supplierId = suppliers.get(spec.supplier);
      const purchaseKey = `demo:purchase:${spec.key}`;
      let purchase = (await client.query('SELECT id,subtotal FROM dinex_supplier_purchases WHERE idempotency_key=$1', [purchaseKey])).rows[0];
      if (!purchase) {
        const lines = spec.lines.map(([description, quantity, unit, unitRate]) => ({ description, quantity, unit, unitRate, total: roundPaise(quantity * unitRate) }));
        const subtotal = roundPaise(lines.reduce((sum, line) => sum + line.total, 0));
        purchase = (await client.query(`INSERT INTO dinex_supplier_purchases(supplier_id,purchased_on,status,subtotal,note,idempotency_key,request_hash,created_by)
          VALUES($1,$2,'posted',$3,'Local demo fixture: sample supplier purchase.',$4,$5,$6) RETURNING id,subtotal`,
        [supplierId, today, subtotal, purchaseKey, hash({ supplierId, lines }), actor.id])).rows[0];
        for (const line of lines) await client.query(`INSERT INTO dinex_supplier_purchase_lines(purchase_id,description,quantity,unit,unit_rate,line_total)
          VALUES($1,$2,$3,$4,$5,$6)`, [purchase.id, line.description, line.quantity, line.unit, line.unitRate, line.total]);
        await client.query("INSERT INTO dinex_supplier_purchase_events(purchase_id,actor_user_id,action,reason) VALUES($1,$2,'posted','Local demo fixture: purchase posted.')", [purchase.id, actor.id]);
      }
      const paymentAmount = roundPaise(Number(purchase.subtotal) * spec.receiptFraction);
      const paymentKey = `demo:supplier-payment:${spec.key}`;
      const payment = (await client.query(`INSERT INTO dinex_supplier_payments(supplier_id,amount,method,status,account_id,reference,note,idempotency_key,request_hash,posted_by)
        VALUES($1,$2,'bank','posted',$3,$4,'Local demo fixture: supplier payment.',$5,$6,$7)
        ON CONFLICT(idempotency_key) DO UPDATE SET account_id=EXCLUDED.account_id RETURNING id`,
      [supplierId, paymentAmount, bankAccountId, `DEMO-SUPPLIER-RECEIPT-${spec.key.toUpperCase()}`, paymentKey, hash({ purchaseId: purchase.id, amount: paymentAmount }), actor.id])).rows[0];
      await client.query('INSERT INTO dinex_supplier_payment_allocations(payment_id,purchase_id,amount) VALUES($1,$2,$3) ON CONFLICT(payment_id,purchase_id) DO NOTHING', [payment.id, purchase.id, paymentAmount]);
    }

    const expenseInputs = [
      [-1, 'Packaging', 860, 'cash', 'Demo meal packaging supplies.'],
      [0, 'Local transport', 540, 'upi', 'Demo ingredient delivery expense.'],
      [0, 'Utilities', 1250, 'bank', 'Demo kitchen utility expense.'],
    ];
    for (const [dayOffset, category, amount, method, note] of expenseInputs) {
      const occurredOn = dateForOffset(today, dayOffset);
      const idempotencyKey = `demo:expense:${category.toLowerCase().replace(/[^a-z]+/g, '-')}:${occurredOn}`;
      const requestHash = hash({ occurredOn, category, amount, method, note });
      const accountId = method === 'cash' ? cashAccountId : bankAccountId;
      const result = await client.query(`INSERT INTO dinex_expenses(incurred_on,category,amount,method,account_id,note,idempotency_key,request_hash,actor_user_id)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) ON CONFLICT(idempotency_key) DO NOTHING RETURNING id`,
      [occurredOn, category, amount, method, accountId, note, idempotencyKey, requestHash, actor.id]);
      if (result.rows[0]) await client.query("INSERT INTO dinex_expense_events(expense_id,actor_user_id,action,reason) VALUES($1,$2,'posted',$3)", [result.rows[0].id, actor.id, 'Local demo fixture: expense posted.']);
    }

    await client.query('COMMIT');
    console.log('Seeded repeatable local demo records without changing staff accounts or business profile.');
    console.log(JSON.stringify({ hospitals: hospitals.length, dishes: dishInputs.length, publishedWeeklyMenu: seedPublishedMenu, hospitalOrders: hospitals.length * 3 * mealSlots.length, hospitalInvoices: 1, hospitalPayments: 1, messCustomers: customerInputs.length, messOrders: orderSpecs.length, individualInvoices: individualInvoiceSpecs.length, suppliers: supplierInputs.length, purchases: purchaseSpecs.length, supplierPayments: purchaseSpecs.length, expenses: expenseInputs.length }));
    console.log('Demo tax inputs are explicitly zero for these fixtures; this does not establish a real GST rule.');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
} catch (error) {
  console.error('Demo seed failed:', error instanceof Error ? error.message : 'unknown error');
  process.exitCode = 1;
} finally {
  await pool.end();
}
