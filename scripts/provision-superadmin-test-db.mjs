import { Pool } from 'pg';

const adminUrl = process.env.PG_ADMIN_URL;
if (!adminUrl || /YOUR_PASSWORD|<your-postgresql-password>/i.test(adminUrl)) {
  console.error('Set the local PostgreSQL administrator password in PG_ADMIN_URL in .env.local.');
  process.exit(1);
}

const target = 'dinex_superadmin_test';
const admin = new Pool({ connectionString: adminUrl, max: 1, connectionTimeoutMillis: 5000 });
try {
  const { rows } = await admin.query('SELECT 1 FROM pg_database WHERE datname=$1', [target]);
  if (rows.length) {
    console.log('The isolated DINEX Super Admin test database already exists; no changes made.');
  } else {
    await admin.query(`CREATE DATABASE ${target}`);
    console.log('Created isolated database dinex_superadmin_test.');
  }
} catch (error) {
  console.error('Could not provision isolated test database:', error instanceof Error ? error.message : 'unknown error');
  process.exitCode = 1;
} finally {
  await admin.end();
}
