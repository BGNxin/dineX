import { Pool } from 'pg';

const connection = process.env.DATABASE_URL;
if (!connection) throw new Error('DATABASE_URL is required.');
if (process.env.NODE_ENV === 'production' || process.env.DINEX_ALLOW_DEMO_SEED !== 'true') {
  throw new Error('Demo seeding is disabled. Set DINEX_ALLOW_DEMO_SEED=true only in local development.');
}

const target = new URL(connection);
if (!['localhost', '127.0.0.1', '::1'].includes(target.hostname) || target.pathname !== '/dinex') {
  throw new Error('Demo seed is restricted to the local dinex database.');
}

const pool = new Pool({ connectionString: connection });
const client = await pool.connect();
try {
  const identity = await client.query('SELECT current_database() AS db, inet_server_addr() AS addr');
  if (identity.rows[0].db !== 'dinex' || !['127.0.0.1', '::1', null].includes(identity.rows[0].addr)) {
    throw new Error('Connected database is not local development DINEX.');
  }

  await client.query('BEGIN');
  await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', ['dinex-local-demo-seed']);
  const actor = (await client.query("SELECT id FROM dinex_users WHERE role='superadmin' AND active=true AND deleted_at IS NULL ORDER BY created_at LIMIT 1")).rows[0];
  if (!actor) throw new Error('Create the local Super Admin account before seeding demo operations.');

  const hospitals = [];
  for (const [name, contact, location] of [['Demo Sunrise Hospital', '020-555-0101', 'Pune'], ['Demo Riverbend Hospital', '020-555-0102', 'Pimpri']]) {
    await client.query('INSERT INTO dinex_hospitals(name,contact,location) VALUES($1,$2,$3) ON CONFLICT DO NOTHING', [name, contact, location]);
    hospitals.push((await client.query('SELECT id FROM dinex_hospitals WHERE lower(trim(name))=lower(trim($1))', [name])).rows[0].id);
  }

  const dishData = [['Demo Poha', 'पोहा', 'Breakfast', 42.5], ['Demo Dal Rice', 'दाल चावल', 'Lunch', 85], ['Demo Tea', 'चहा', 'Tea', 15], ['Demo Veg Thali', 'भाजी थाळी', 'Dinner', 110]];
  const dishIds = [];
  for (const [name, localName, category, rate] of dishData) {
    const existing = (await client.query('SELECT id FROM dinex_dishes WHERE lower(trim(name))=lower(trim($1))', [name])).rows[0];
    if (existing) {
      dishIds.push(existing.id);
    } else {
      const inserted = await client.query('INSERT INTO dinex_dishes(name,local_name,category,unit_rate) VALUES($1,$2,$3,$4) RETURNING id', [name, localName, category, rate]);
      dishIds.push(inserted.rows[0].id);
    }
  }

  const monday = (await client.query("SELECT date_trunc('week',CURRENT_DATE)::date AS d")).rows[0].d;
  const menu = (await client.query("INSERT INTO dinex_weekly_menus(week_start,created_by) VALUES($1,$2) ON CONFLICT DO NOTHING RETURNING id", [monday, actor.id])).rows[0]
    ?? (await client.query("SELECT id FROM dinex_weekly_menus WHERE week_start=$1 AND status='draft' ORDER BY created_at DESC LIMIT 1", [monday])).rows[0];
  if (menu) {
    for (const [weekday, slot, dishId] of [[1, 'breakfast', dishIds[0]], [1, 'lunch', dishIds[1]], [1, 'tea', dishIds[2]], [1, 'dinner', dishIds[3]]]) {
      await client.query('INSERT INTO dinex_weekly_menu_items(weekly_menu_id,weekday,meal_slot,dish_id) VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING', [menu.id, weekday, slot, dishId]);
    }
  }

  const slots = [['tea', dishIds[2]], ['breakfast', dishIds[0]], ['lunch', dishIds[1]], ['eveningTea', dishIds[2]], ['dinner', dishIds[3]]];
  for (const hospitalId of hospitals) {
    for (const [slot, dishId] of slots) {
      const order = (await client.query(`INSERT INTO dinex_hospital_service_orders(hospital_id,service_date,meal_slot,status,created_by,confirmed_by,confirmed_at)
        VALUES($1,CURRENT_DATE,$2,'confirmed',$3,$3,now()) ON CONFLICT(hospital_id,service_date,meal_slot) DO NOTHING RETURNING id`, [hospitalId, slot, actor.id])).rows[0];
      if (!order) continue;

      const dish = (await client.query('SELECT name FROM dinex_dishes WHERE id=$1', [dishId])).rows[0];
      const line = (await client.query('INSERT INTO dinex_hospital_service_order_lines(order_id,dish_id,description,requested_quantity,confirmed_quantity) VALUES($1,$2,$3,35,32) RETURNING id', [order.id, dishId, dish.name])).rows[0];
      await client.query(`INSERT INTO dinex_hospital_order_events(order_id,actor_user_id,event_type,reason,changes)
        VALUES($1,$2,'confirmed','Local demo fixture: confirmed meal count.',jsonb_build_object('lineId',$3::text,'confirmedQuantity',32))`, [order.id, actor.id, line.id]);
    }
  }

  await client.query('COMMIT');
  console.log('Local demo hospitals, dishes, weekly draft and confirmed meal orders are ready. No invoices or payments were seeded.');
} catch (error) {
  await client.query('ROLLBACK').catch(() => {});
  console.error('Demo seed failed:', error instanceof Error ? error.message : 'unknown error');
  process.exitCode = 1;
} finally {
  client.release();
  await pool.end();
}
