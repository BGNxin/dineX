import { Pool } from 'pg';

const connection = process.env.DATABASE_URL;
if (!connection) throw new Error('DATABASE_URL is required.');
if (process.env.NODE_ENV === 'production' || process.env.DINEX_ALLOW_DEMO_SEED !== 'true') {
  throw new Error('Upcoming menu seeding is disabled. Set DINEX_ALLOW_DEMO_SEED=true only in local development.');
}

const target = new URL(connection);
if (!['localhost', '127.0.0.1', '::1'].includes(target.hostname) || target.pathname !== '/dinex' || (target.port || '5432') !== '5433') {
  throw new Error('Upcoming menu seed is restricted to the local dinex database on port 5433.');
}

const pool = new Pool({ connectionString: connection, max: 1 });
const menuBySlot = {
  tea: ['Demo Masala Chai', 'Demo Biscuit Pack'],
  breakfast: ['Demo Vegetable Poha', 'Demo Idli Sambhar'],
  lunch: ['Demo Paneer Butter Masala', 'Demo Jeera Rice', 'Demo Veg Thali'],
  eveningTea: ['Demo Evening Tea', 'Demo Vegetable Upma'],
  dinner: ['Demo Chapati (2 pcs)', 'Demo Mixed Vegetable', 'Demo Dal Rice'],
};
const mealSlots = Object.keys(menuBySlot);
const addDays = (value, amount) => {
  const date = new Date(`${value}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + amount);
  return date.toISOString().slice(0, 10);
};

try {
  const client = await pool.connect();
  try {
    const identity = await client.query('SELECT current_database() AS db,inet_server_addr()::text AS address,inet_server_port() AS port');
    if (identity.rows[0].db !== 'dinex' || Number(identity.rows[0].port) !== 5433 || !['127.0.0.1/32', '::1/128', null].includes(identity.rows[0].address)) {
      throw new Error('Connected database is not local development DINEX.');
    }

    await client.query('BEGIN');
    await client.query("SELECT pg_advisory_xact_lock(hashtextextended('dinex-upcoming-menu-seed-v1',0))");
    const actor = (await client.query("SELECT id FROM dinex_users WHERE role='superadmin' AND active=true AND deleted_at IS NULL ORDER BY created_at LIMIT 1")).rows[0];
    if (!actor) throw new Error('Create the local Super Admin account before seeding the menu.');
    const today = (await client.query('SELECT CURRENT_DATE::text AS today')).rows[0].today;
    const monday = addDays(today, -(new Date(`${today}T00:00:00Z`).getUTCDay() + 6) % 7);
    const existing = (await client.query('SELECT id,status FROM dinex_weekly_menus WHERE week_start=$1 FOR UPDATE', [monday])).rows[0];
    if (existing?.status === 'published') {
      const seeded = await client.query(`SELECT 1 FROM dinex_weekly_menu_events WHERE weekly_menu_id=$1 AND action='created'
        AND reason='Local demo fixture: upcoming menu seeded from canonical dishes.' LIMIT 1`, [existing.id]);
      if (!seeded.rowCount) throw new Error('A published schedule already exists for the current week; no menu data was changed.');
      const itemCount = Number((await client.query('SELECT count(*)::int AS count FROM dinex_weekly_menu_items WHERE weekly_menu_id=$1', [existing.id])).rows[0].count);
      await client.query('COMMIT');
      console.log(JSON.stringify({ seeded: true, alreadyPresent: true, weekStart: monday, dates: [today, addDays(today, 3)], days: 4, slotsPerDay: mealSlots.length, menuItems: itemCount }));
    } else {
      if (existing) throw new Error('A draft schedule already exists for the current week; review it in the menu editor before seeding.');

      const dishRows = await client.query("SELECT id,name FROM dinex_dishes WHERE active=true AND name=ANY($1::text[])", [Object.values(menuBySlot).flat()]);
      const dishes = new Map(dishRows.rows.map((dish) => [dish.name, dish.id]));
      const missing = Object.values(menuBySlot).flat().filter((name) => !dishes.has(name));
      if (missing.length) throw new Error(`Required canonical demo dishes are missing: ${missing.join(', ')}.`);

      const menu = (await client.query("INSERT INTO dinex_weekly_menus(week_start,created_by) VALUES($1,$2) RETURNING id", [monday, actor.id])).rows[0];
      let inserted = 0;
      for (let offset = 0; offset <= 3; offset += 1) {
        const date = addDays(today, offset);
        const weekday = new Date(`${date}T00:00:00Z`).getUTCDay() || 7;
        const special = menuBySlot.lunch[offset % menuBySlot.lunch.length];
        for (const slot of mealSlots) {
          for (const name of menuBySlot[slot]) {
            await client.query(`INSERT INTO dinex_weekly_menu_items(weekly_menu_id,weekday,meal_slot,dish_id,available,is_special)
              VALUES($1,$2,$3,$4,true,$5)`, [menu.id, weekday, slot, dishes.get(name), slot === 'lunch' && name === special]);
            inserted += 1;
          }
        }
      }
      await client.query("UPDATE dinex_weekly_menus SET status='published',published_at=now(),published_by=$2 WHERE id=$1", [menu.id, actor.id]);
      await client.query(`INSERT INTO dinex_weekly_menu_events(weekly_menu_id,actor_user_id,action,reason,changes)
        VALUES($1,$2,'created','Local demo fixture: upcoming menu seeded from canonical dishes.',$3::jsonb),
              ($1,$2,'published','Local demo fixture: upcoming menu published.',$3::jsonb)`, [menu.id, actor.id, JSON.stringify({ dates: [today, addDays(today, 3)], itemCount: inserted, demo: true })]);
      await client.query('COMMIT');
      console.log(JSON.stringify({ seeded: true, weekStart: monday, dates: [today, addDays(today, 3)], days: 4, slotsPerDay: mealSlots.length, menuItems: inserted, canonicalDishCount: dishes.size }));
    }
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally { client.release(); }
} finally { await pool.end(); }
