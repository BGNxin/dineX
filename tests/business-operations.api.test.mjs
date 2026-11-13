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

  async function runIndividualOrderSmoke(username, password) {
    await new Promise((resolveRun, rejectRun) => {
      const child = spawn(process.execPath, ['--env-file-if-exists=.env.local', 'tests/individual-order-api-smoke.mjs'], {
        cwd: process.cwd(),
        env: {
          ...process.env,
          DATABASE_URL: isolatedUrl,
          DINEX_TEST_BASE_URL: 'http://127.0.0.1:3011',
          DINEX_TEST_USERNAME: username,
          DINEX_TEST_PASSWORD: password,
        },
        stdio: 'inherit',
      });
      child.once('error', rejectRun);
      child.once('exit', (code) => code === 0 ? resolveRun() : rejectRun(new Error(`Individual order API smoke test exited ${code}.`)));
    });
  }

  const ownerCookie = await login(ownerName, ownerPassword);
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
  await runIndividualOrderSmoke(activeOwnerUsername, activeOwnerUsername === ownerName ? ownerPassword : secondOwnerPassword);
  assert.equal((await request('/api/hospitals', { cookie: managerCookie })).status, 403, 'ungranted manager cannot read hospital records');

  const hospitalResponse = await post(ownerCookieForOperations, '/api/hospitals', { name: `API Hospital ${randomUUID().slice(0, 6)}`, contact: 'Unit 4', location: 'Pune' });
  assert.equal(hospitalResponse.status, 201);
  const hospital = (await readJson(hospitalResponse)).hospital;
  assert.ok(hospital.id);
  assert.equal((await request(`/api/hospitals/${hospital.id}`, { cookie: ownerCookieForOperations })).status, 200);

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
  const menuResponse = await post(ownerCookieForOperations, '/api/menu/weekly', { weekStart: '2026-11-09', items: [{ weekday: 4, mealSlot: 'lunch', dishId: dish.id, available: true }] });
  assert.equal(menuResponse.status, 201);
  const menu = (await readJson(menuResponse)).schedule;
  assert.equal((await post(ownerCookieForOperations, `/api/menu/weekly/${menu.id}/publish`, {})).status, 200);
  const staffMenu = await request('/api/menu/weekly?weekStart=2026-11-09', { cookie: ownerCookieForOperations });
  assert.equal((await readJson(staffMenu)).schedules[0].items[0].dishId, dish.id);
  const publicMenu = await request('/api/menu/public?date=2026-11-12');
  assert.equal(publicMenu.status, 200);
  assert.equal((await readJson(publicMenu)).menu[0].dishId, dish.id);

  const hospitalOrderResponse = await post(ownerCookieForOperations, '/api/hospital-orders', { hospitalId: hospital.id, serviceDate: '2026-11-12', mealSlot: 'lunch', lines: [{ dishId: dish.id, description: dish.name, requestedQuantity: 30 }] });
  assert.equal(hospitalOrderResponse.status, 201);
  const hospitalOrder = (await readJson(hospitalOrderResponse)).order;
  assert.equal(hospitalOrder.status, 'draft');
  const confirmation = await post(ownerCookieForOperations, `/api/hospital-orders/${hospitalOrder.id}/confirm`, { reason: 'Daily meal count confirmed', lines: [{ lineId: hospitalOrder.lines[0].id, confirmedQuantity: 25 }] });
  const confirmationBody = await readJson(confirmation);
  assert.equal(confirmation.status, 200, confirmationBody.error);
  assert.equal(confirmationBody.order.lines[0].confirmedQuantity, 25);
  const hospitalInvoicePayload = { hospitalId: hospital.id, periodStart: '2026-11-12', periodEnd: '2026-11-12', taxRate: 0, idempotencyKey: `hospital-invoice-${randomUUID()}`, lines: [{ orderId: hospitalOrder.id, orderLineId: hospitalOrder.lines[0].id, quantity: 20, unitRate: 123.45 }] };
  const hospitalInvoiceResponse = await post(ownerCookieForOperations, '/api/hospital-invoices', hospitalInvoicePayload);
  const hospitalInvoiceBody = await readJson(hospitalInvoiceResponse);
  assert.equal(hospitalInvoiceResponse.status, 201, hospitalInvoiceBody.error);
  const hospitalInvoice = hospitalInvoiceBody.invoice;
  assert.equal(hospitalInvoice.lines[0].quantity, 20, 'invoice uses explicitly billed quantity, not confirmed quantity');
  assert.equal(hospitalInvoice.lines[0].unitRate, 123.45, 'invoice uses explicitly entered rate');
  assert.equal(hospitalInvoice.total, 2469);
  const hospitalPayment = await post(ownerCookieForOperations, '/api/hospital-payments', { amount: 800, method: 'bank', idempotencyKey: `hospital-payment-${randomUUID()}`, allocations: [{ invoiceId: hospitalInvoice.id, amount: 800 }] });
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
  const dishExport = await request('/api/export/dishes', { cookie: ownerCookieForOperations });
  assert.equal(dishExport.status, 200); assert.match(dishExport.headers.get('content-type'), /text\/csv/);

  const supplierResponse = await post(ownerCookieForOperations, '/api/suppliers', { name: `API Supplier ${randomUUID().slice(0, 6)}`, phone: '9876543210' });
  assert.equal(supplierResponse.status, 201);
  const supplier = (await readJson(supplierResponse)).supplier;
  const purchasePayload = { supplierId: supplier.id, purchasedOn: '2026-11-12', idempotencyKey: `purchase-${randomUUID()}`, lines: [{ description: 'Rice', quantity: 2, unit: 'kg', unitRate: 100 }] };
  const purchaseResponse = await post(ownerCookieForOperations, '/api/purchases', purchasePayload);
  assert.equal(purchaseResponse.status, 201);
  const purchase = (await readJson(purchaseResponse)).purchase;
  assert.equal(purchase.total, 200);
  assert.equal((await post(ownerCookieForOperations, '/api/purchases', purchasePayload)).status, 200, 'purchase retry must be idempotent');

  const paymentOne = { supplierId: supplier.id, amount: 150, method: 'bank', idempotencyKey: `supplier-payment-${randomUUID()}`, allocations: [{ purchaseId: purchase.id, amount: 150 }] };
  const paymentTwo = { ...paymentOne, idempotencyKey: `supplier-payment-${randomUUID()}` };
  const concurrent = await Promise.all([post(ownerCookieForOperations, '/api/supplier-payments', paymentOne), post(ownerCookieForOperations, '/api/supplier-payments', paymentTwo)]);
  assert.deepEqual(concurrent.map((response) => response.status).sort(), [201, 409], 'purchase row locks must prevent concurrent over-allocation');
  const successful = concurrent.find((response) => response.status === 201);
  const paymentId = (await readJson(successful)).paymentId;
  const ledgerResponse = await request(`/api/suppliers/${supplier.id}`, { cookie: ownerCookieForOperations });
  assert.equal(ledgerResponse.status, 200);
  assert.equal((await readJson(ledgerResponse)).totals.outstanding, 50);

  const expensePayload = { incurredOn: '2026-11-12', category: 'Utilities', amount: 125.5, method: 'cash', idempotencyKey: `expense-${randomUUID()}`, note: 'Test expense' };
  const expenseResponse = await post(ownerCookieForOperations, '/api/expenses', expensePayload);
  assert.equal(expenseResponse.status, 201);
  const expense = (await readJson(expenseResponse)).expense;
  assert.equal((await post(ownerCookieForOperations, '/api/expenses', expensePayload)).status, 200, 'expense retry must be idempotent');
  assert.equal((await post(ownerCookieForOperations, `/api/expenses/${expense.id}/reversal`, { reason: 'Test expense correction' })).status, 200);
  const expenses = await request('/api/expenses?includeReversed=true', { cookie: ownerCookieForOperations });
  assert.ok((await readJson(expenses)).expenses.some((row) => row.id === expense.id && row.reversalReason));

  assert.equal((await post(ownerCookieForOperations, `/api/supplier-payments/${paymentId}/reversal`, { reason: 'Test supplier payment correction' })).status, 200);
  const purchaseReversal = await post(ownerCookieForOperations, `/api/purchases/${purchase.id}/reversal`, { reason: 'Test purchase correction' });
  assert.equal(purchaseReversal.status, 200, (await readJson(purchaseReversal)).error);
  const finalLedger = await request(`/api/suppliers/${supplier.id}`, { cookie: ownerCookieForOperations });
  assert.equal((await readJson(finalLedger)).totals.outstanding, 0);

  const largeBody = new ReadableStream({ start(controller) { controller.enqueue(new TextEncoder().encode(' '.repeat(1100000))); controller.close(); } });
  const tooLarge = await fetch(`${baseUrl}/api/expenses`, { method: 'POST', headers: { Cookie: ownerCookieForOperations, 'Content-Type': 'application/json' }, body: largeBody, duplex: 'half' });
  assert.equal(tooLarge.status, 413);

  console.log('Isolated HTTP workflow passed: permissions, hospitals, menu publication/public read, quantity confirmation, supplier purchase/payables/over-allocation/reversals, expense idempotency/reversal and body-size limits.');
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
