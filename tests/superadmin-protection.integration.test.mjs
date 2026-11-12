import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import {
  assertActiveSuperAdminRemains,
  LastActiveSuperAdminError,
  lockUserManagementContext,
  UserAccessChangedError,
} from '../lib/server/user-administration.ts';

const configuredDatabaseUrl = process.env.DINEX_SUPERADMIN_TEST_DATABASE_URL;
const databaseUrl = configuredDatabaseUrl && !/YOUR_PASSWORD|<your-postgresql-password>/i.test(configuredDatabaseUrl)
  ? configuredDatabaseUrl
  : undefined;

test('Super Admin account invariant against an isolated PostgreSQL database', { skip: !databaseUrl }, async (t) => {
  const url = new URL(databaseUrl);
  assert.equal(url.pathname, '/dinex_superadmin_test', 'refusing to run outside the isolated dinex_superadmin_test database');
  if (process.env.DATABASE_URL) {
    const configured = new URL(process.env.DATABASE_URL);
    assert.notEqual(`${configured.host}${configured.pathname}`, `${url.host}${url.pathname}`, 'test database must differ from DATABASE_URL');
  }

  const pool = new Pool({ connectionString: databaseUrl, max: 8 });
  const schema = `superadmin_test_${randomUUID().replaceAll('-', '')}`;
  const quotedSchema = `"${schema}"`;
  const admin = await pool.connect();

  async function connect() {
    const client = await pool.connect();
    await client.query(`SET search_path TO ${quotedSchema}`);
    return client;
  }

  async function reset(users) {
    const client = await connect();
    try {
      await client.query('DELETE FROM dinex_users');
      for (const user of users) {
        await client.query(`INSERT INTO dinex_users(id,username,display_name,role,active,deleted_at,auth_version,permissions)
          VALUES($1,$2,$2,$3,$4,$5,$6,'{}')`, [user.id, user.id, user.role, user.active, user.deletedAt, user.authVersion]);
      }
    } finally {
      client.release();
    }
  }

  function owner() {
    return { id: randomUUID(), username: '', displayName: '', role: 'superadmin', active: true, permissions: [], authVersion: 1 };
  }

  async function applyChange(actor, targetId, nextState) {
    const client = await connect();
    try {
      await client.query('BEGIN');
      const context = await lockUserManagementContext(client, actor, targetId);
      if (!context.target) throw new Error('Target account missing in integration fixture.');
      await assertActiveSuperAdminRemains(client, context.target, nextState);
      await client.query('UPDATE dinex_users SET role=$2,active=$3,deleted_at=$4,auth_version=auth_version+1 WHERE id=$1',
        [targetId, nextState.role, nextState.active, nextState.deleted_at]);
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  async function activeOwnerCount() {
    const client = await connect();
    try {
      const { rows } = await client.query("SELECT count(*)::int AS count FROM dinex_users WHERE role='superadmin' AND active=true AND deleted_at IS NULL");
      return rows[0].count;
    } finally {
      client.release();
    }
  }

  try {
    await admin.query(`CREATE SCHEMA ${quotedSchema}`);
    await admin.query(`SET search_path TO ${quotedSchema}`);
    await admin.query(`CREATE TABLE dinex_users (
      id uuid PRIMARY KEY, username text NOT NULL, display_name text NOT NULL, role text NOT NULL,
      active boolean NOT NULL, deleted_at timestamptz, auth_version integer NOT NULL,
      permissions text[] NOT NULL DEFAULT '{}'
    )`);

    await t.test('deactivates one Super Admin when another active owner remains', async () => {
      const actor = owner(); const target = owner();
      await reset([actor, target]);
      await applyChange(actor, target.id, { role: 'superadmin', active: false, deleted_at: null });
      assert.equal(await activeOwnerCount(), 1);
    });

    await t.test('rejects deactivation of the last active Super Admin', async () => {
      const actor = owner();
      await reset([actor]);
      await assert.rejects(applyChange(actor, actor.id, { role: 'superadmin', active: false, deleted_at: null }), LastActiveSuperAdminError);
      assert.equal(await activeOwnerCount(), 1);
    });

    await t.test('rejects demotion of the last active Super Admin', async () => {
      const actor = owner();
      await reset([actor]);
      await assert.rejects(applyChange(actor, actor.id, { role: 'admin', active: true, deleted_at: null }), LastActiveSuperAdminError);
      assert.equal(await activeOwnerCount(), 1);
    });

    await t.test('rejects soft deletion of the last active Super Admin', async () => {
      const actor = owner();
      await reset([actor]);
      await assert.rejects(applyChange(actor, actor.id, { role: 'superadmin', active: false, deleted_at: new Date() }), LastActiveSuperAdminError);
      assert.equal(await activeOwnerCount(), 1);
    });

    await t.test('serializes concurrent attempts by two owners to deactivate each other', async () => {
      const first = owner(); const second = owner();
      await reset([first, second]);
      const outcomes = await Promise.allSettled([
        applyChange(first, second.id, { role: 'superadmin', active: false, deleted_at: null }),
        applyChange(second, first.id, { role: 'superadmin', active: false, deleted_at: null }),
      ]);
      assert.equal(outcomes.filter((result) => result.status === 'fulfilled').length, 1);
      assert.equal(outcomes.filter((result) => result.status === 'rejected').length, 1);
      assert.equal(await activeOwnerCount(), 1);
      const failure = outcomes.find((result) => result.status === 'rejected');
      assert.ok(failure.reason instanceof UserAccessChangedError || failure.reason instanceof LastActiveSuperAdminError);
    });

    await t.test('rejects an owner request after its actor is revoked while waiting for the account lock', async () => {
      const actor = owner(); const target = owner();
      await reset([actor, target]);
      const revoker = await connect();
      await revoker.query('BEGIN');
      await revoker.query("SELECT pg_advisory_xact_lock(hashtextextended('dinex-active-superadmin',0))");
      const waitingRequest = applyChange(actor, target.id, { role: 'superadmin', active: false, deleted_at: null });

      try {
        const deadline = Date.now() + 2000;
        let waiting = 0;
        while (Date.now() < deadline && waiting === 0) {
          const result = await admin.query("SELECT count(*)::int AS count FROM pg_locks WHERE locktype='advisory' AND NOT granted");
          waiting = result.rows[0].count;
          if (!waiting) await new Promise((resolve) => setTimeout(resolve, 10));
        }
        assert.ok(waiting > 0, 'the account mutation should be waiting on the held advisory lock');
        await revoker.query('UPDATE dinex_users SET active=false,auth_version=auth_version+1 WHERE id=$1', [actor.id]);
        await revoker.query('COMMIT');
        await assert.rejects(waitingRequest, UserAccessChangedError);
        assert.equal(await activeOwnerCount(), 1);
      } finally {
        await revoker.query('ROLLBACK').catch(() => {});
        revoker.release();
      }
    });
  } finally {
    await admin.query('DROP SCHEMA IF EXISTS ' + quotedSchema + ' CASCADE').catch(() => {});
    admin.release();
    await pool.end();
  }
});
