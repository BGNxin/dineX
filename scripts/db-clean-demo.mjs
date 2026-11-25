import { readFile, stat } from 'node:fs/promises';
import { Pool } from 'pg';

const connection = process.env.DATABASE_URL;
const backupPath = process.argv[2];
if (!connection) throw new Error('DATABASE_URL is required.');
if (!backupPath) throw new Error('Pass the verified local custom-format backup path as the first argument.');
if (process.env.NODE_ENV === 'production') throw new Error('Demo cleanup is blocked in production mode.');

const target = new URL(connection);
if (!['localhost', '127.0.0.1', '::1'].includes(target.hostname) || target.pathname !== '/dinex' || (target.port || '5432') !== '5433') {
  throw new Error('Demo cleanup is restricted to the local dinex database on port 5433.');
}
const backupStat = await stat(backupPath);
const backupHeader = await readFile(backupPath, { encoding: null }).then((value) => value.subarray(0, 5).toString('ascii'));
if (backupStat.size < 1000 || backupHeader !== 'PGDMP') throw new Error('The required PostgreSQL custom-format backup could not be verified.');

const pool = new Pool({ connectionString: connection, max: 1 });
const counts = {};
try {
  const client = await pool.connect();
  try {
    const identity = await client.query('SELECT current_database() AS db,inet_server_addr()::text AS address,inet_server_port() AS port');
    if (identity.rows[0].db !== 'dinex' || Number(identity.rows[0].port) !== 5433 || !['127.0.0.1/32', '::1/128', null].includes(identity.rows[0].address)) {
      throw new Error('Connected database is not local development DINEX.');
    }

    await client.query('BEGIN');
    await client.query("SELECT pg_advisory_xact_lock(hashtextextended('dinex-local-demo-cleanup-v1',0))");
    const protectedRows = await client.query(`SELECT
      (SELECT count(*) FROM dinex_hospital_invoices i JOIN dinex_hospitals h ON h.id=i.hospital_id WHERE h.name ILIKE 'Demo %')::int AS hospital_invoices,
      (SELECT count(*) FROM dinex_hospital_payments p JOIN dinex_hospitals h ON h.id=p.hospital_id WHERE h.name ILIKE 'Demo %')::int AS hospital_payments,
      (SELECT count(*) FROM dinex_individual_order_invoices i JOIN dinex_individual_orders o ON o.id=i.order_id JOIN dinex_mess_customers c ON c.id=o.customer_id WHERE c.display_name ILIKE 'Demo %')::int AS individual_invoices,
      (SELECT count(*) FROM dinex_individual_payments p JOIN dinex_mess_customers c ON c.id=p.customer_id WHERE c.display_name ILIKE 'Demo %')::int AS individual_payments,
      (SELECT count(*) FROM dinex_supplier_purchases p JOIN dinex_suppliers s ON s.id=p.supplier_id WHERE s.name ILIKE 'Demo %')::int AS supplier_purchases,
      (SELECT count(*) FROM dinex_supplier_payments p JOIN dinex_suppliers s ON s.id=p.supplier_id WHERE s.name ILIKE 'Demo %')::int AS supplier_payments,
      (SELECT count(*) FROM dinex_expenses WHERE idempotency_key LIKE 'demo:%')::int AS demo_expenses,
      (SELECT count(*) FROM dinex_cashbook_entries WHERE idempotency_key LIKE 'demo:%')::int AS demo_cashbook_entries`);
    const protectedCounts = protectedRows.rows[0];
    if (Object.values(protectedCounts).some((count) => Number(count) > 0)) {
      throw new Error('Demo financial history exists. It was preserved; use audited reversals/credits instead of cleanup.');
    }

    const demoHospitalOrders = await client.query(`SELECT o.id FROM dinex_hospital_service_orders o
      JOIN dinex_hospitals h ON h.id=o.hospital_id WHERE h.name ILIKE 'Demo %'`);
    if (demoHospitalOrders.rows.length) {
      const invoiced = await client.query(`SELECT count(*)::int n FROM dinex_hospital_invoice_lines l
        WHERE l.hospital_order_id=ANY($1::uuid[])`, [demoHospitalOrders.rows.map((row) => row.id)]);
      if (invoiced.rows[0].n > 0) throw new Error('Demo hospital orders have invoice history and were not deleted.');
      const events = await client.query('DELETE FROM dinex_hospital_order_events WHERE order_id=ANY($1::uuid[])', [demoHospitalOrders.rows.map((row) => row.id)]);
      const orders = await client.query('DELETE FROM dinex_hospital_service_orders WHERE id=ANY($1::uuid[])', [demoHospitalOrders.rows.map((row) => row.id)]);
      counts.hospitalOrderEvents = events.rowCount;
      counts.hospitalOrders = orders.rowCount;
    }

    const demoHospitalDelete = await client.query("DELETE FROM dinex_hospitals WHERE name ILIKE 'Demo %'");
    counts.hospitals = demoHospitalDelete.rowCount;

    const demoMenus = await client.query(`SELECT DISTINCT m.id FROM dinex_weekly_menus m
      WHERE EXISTS (SELECT 1 FROM dinex_weekly_menu_items i WHERE i.weekly_menu_id=m.id)
        AND NOT EXISTS (SELECT 1 FROM dinex_weekly_menu_items i JOIN dinex_dishes d ON d.id=i.dish_id
          WHERE i.weekly_menu_id=m.id AND d.name NOT ILIKE 'Demo %')`);
    if (demoMenus.rows.length) {
      const menuIds = demoMenus.rows.map((row) => row.id);
      const events = await client.query('DELETE FROM dinex_weekly_menu_events WHERE weekly_menu_id=ANY($1::uuid[])', [menuIds]);
      const menus = await client.query('DELETE FROM dinex_weekly_menus WHERE id=ANY($1::uuid[])', [menuIds]);
      counts.weeklyMenuEvents = events.rowCount;
      counts.weeklyMenus = menus.rowCount;
    }

    const demoDishIds = (await client.query("SELECT id FROM dinex_dishes WHERE name ILIKE 'Demo %'")).rows.map((row) => row.id);
    let dishesDeleted = 0;
    let dishesDeactivated = 0;
    for (const dishId of demoDishIds) {
      const references = await client.query(`SELECT
        EXISTS(SELECT 1 FROM dinex_weekly_menu_items WHERE dish_id=$1) OR
        EXISTS(SELECT 1 FROM dinex_hospital_service_order_lines WHERE dish_id=$1) OR
        EXISTS(SELECT 1 FROM dinex_individual_order_lines WHERE dish_id=$1::text) AS in_use`, [dishId]);
      if (references.rows[0].in_use) {
        const result = await client.query('UPDATE dinex_dishes SET active=false,updated_at=now() WHERE id=$1 AND active', [dishId]);
        dishesDeactivated += result.rowCount;
      } else {
        const result = await client.query('DELETE FROM dinex_dishes WHERE id=$1', [dishId]);
        dishesDeleted += result.rowCount;
      }
    }
    counts.dishesDeleted = dishesDeleted;
    counts.dishesDeactivatedForHistory = dishesDeactivated;

    const demoCustomers = await client.query("SELECT id FROM dinex_mess_customers WHERE display_name ILIKE 'Demo %'");
    if (demoCustomers.rows.length) {
      const customerIds = demoCustomers.rows.map((row) => row.id);
      const references = await client.query(`SELECT count(*)::int n FROM dinex_individual_order_invoices i
        JOIN dinex_individual_orders o ON o.id=i.order_id WHERE o.customer_id=ANY($1::uuid[])`, [customerIds]);
      const payments = await client.query('SELECT count(*)::int n FROM dinex_individual_payments WHERE customer_id=ANY($1::uuid[])', [customerIds]);
      if (references.rows[0].n || payments.rows[0].n) throw new Error('Demo customer billing history exists and was preserved.');
      const customerOrders = await client.query('DELETE FROM dinex_individual_orders WHERE customer_id=ANY($1::uuid[])', [customerIds]);
      const customers = await client.query('DELETE FROM dinex_mess_customers WHERE id=ANY($1::uuid[])', [customerIds]);
      counts.individualOrders = customerOrders.rowCount;
      counts.customers = customers.rowCount;
    }

    const demoSuppliers = await client.query("SELECT id FROM dinex_suppliers WHERE name ILIKE 'Demo %'");
    if (demoSuppliers.rows.length) {
      const supplierIds = demoSuppliers.rows.map((row) => row.id);
      const history = await client.query(`SELECT
        (SELECT count(*) FROM dinex_supplier_purchases WHERE supplier_id=ANY($1::uuid[]))::int purchases,
        (SELECT count(*) FROM dinex_supplier_payments WHERE supplier_id=ANY($1::uuid[]))::int payments`, [supplierIds]);
      if (history.rows[0].purchases || history.rows[0].payments) throw new Error('Demo supplier financial history exists and was preserved.');
      const suppliers = await client.query('DELETE FROM dinex_suppliers WHERE id=ANY($1::uuid[])', [supplierIds]);
      counts.suppliers = suppliers.rowCount;
    }

    await client.query('COMMIT');
    console.log(`Removed clearly marked legacy demo records from local dinex after verifying backup (${backupStat.size} bytes).`);
    console.log(JSON.stringify(counts));
    console.log('Staff users, sessions, business profile, non-demo dishes and all financial history were preserved.');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
} catch (error) {
  console.error('Demo cleanup failed:', error instanceof Error ? error.message : 'unknown error');
  process.exitCode = 1;
} finally {
  await pool.end();
}
