import { randomBytes, scryptSync } from 'node:crypto';
import { Pool } from 'pg';

if (!process.env.DATABASE_URL) {
  console.error('DATABASE_URL is not set. Add it to .env.local.');
  process.exit(1);
}

const pool = new Pool({ connectionString: process.env.DATABASE_URL });
const hashPassword = (password) => {
  const salt = randomBytes(16);
  return `scrypt$${salt.toString('hex')}$${scryptSync(password, salt, 64).toString('hex')}`;
};

const seeds = [
  ['superadmin', 'Super Admin', 'superadmin', []],
  ['admin', 'Admin', 'admin', ['dashboard.view','hospitals.view','catering.view','orders.view','orders.create','orders.update','orders.cancel','kitchen.view','kitchen.update','customers.view','customers.create','customers.update','billing.view','payments.view','payments.record','cashbook.view','cashbook.create','cashbook.update','menu.view','menu.edit','menu.publish','suppliers.view','suppliers.create','suppliers.update','purchases.view','purchases.create','purchases.update','purchases.receive','inventory.view','inventory.adjust','inventory.transfer','reports.view','reports.export','users.view','users.create','users.update','users.delete','roles.manage','account.password_change','settings.view','settings.update']],
  ['manager', 'Manager', 'manager', ['dashboard.view','hospitals.view','catering.view','orders.view','orders.create','orders.update','orders.cancel','kitchen.view','kitchen.update','customers.view','customers.create','billing.view','payments.view','payments.record','menu.view','reports.view','users.view','users.update','account.password_change']],
  ['billing.staff', 'Billing Staff', 'staff', ['dashboard.view','orders.view','customers.view','billing.view','payments.view','payments.record']],
  ['kitchen.staff', 'Kitchen Staff', 'staff', ['dashboard.view','orders.view','kitchen.view','kitchen.update']],
];

try {
  const { rows } = await pool.query('SELECT count(*)::int AS count FROM dinex_users');
  if (rows[0].count) console.log('DINEX users already exist; seed skipped.');
  else {
    await pool.query('BEGIN');
    try {
      for (const [username, name, role, permissions] of seeds) {
        await pool.query('INSERT INTO dinex_users(username,display_name,role,password_hash,permissions) VALUES($1,$2,$3,$4,$5)',
          [username, name, role, hashPassword('demopsps@'), permissions]);
      }
      await pool.query('COMMIT');
      console.log('Created initial staff accounts. Shared initial password: demopsps@');
      console.log('Logins: superadmin, admin, manager, billing.staff, kitchen.staff');
    } catch (error) {
      await pool.query('ROLLBACK');
      throw error;
    }
  }
} catch (error) {
  console.error('Seed failed:', error);
  process.exitCode = 1;
} finally {
  await pool.end();
}
