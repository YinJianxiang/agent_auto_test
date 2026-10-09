'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { withTaskFixtures, fixturePlan, recoverFixtures, fixtureDefinitionIssues } = require('../tools/data-fixtures');
const { readDocument, writeDocument } = require('../tools/common');
const { fixtureDatabase, fixtureConfig } = require('./helpers/fixture-database');

function setup(t) {
  const manifestDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'task-fixtures-'));
  const { db, connect } = fixtureDatabase();
  t.after(() => { db.close(); fs.rmSync(manifestDirectory, { recursive: true, force: true }); });
  return { ...fixtureConfig(), db, connect, manifestDirectory, runId: 'test-run' };
}
const manifest = (dir) => path.join(dir, fs.readdirSync(dir).find((f) => f.endsWith('.json')));

test('generic multi-table fixtures create, verify, expose values and clean in reverse FK order', async (t) => {
  const c = setup(t);
  const result = await withTaskFixtures({ ...c, execute: async ({ fixtures }) => {
    const actual = c.db.prepare('SELECT * FROM orders').all();
    assert.equal(actual.length, 1);
    assert.equal(actual[0].customer_id, fixtures.buyer.rows[0].id);
    assert.equal(actual[0].amount, 12.5);
    assert.equal(readDocument(manifest(c.manifestDirectory)).status, 'running');
    return 'case-result';
  } });
  assert.equal(result.result, 'case-result');
  assert.equal(c.db.prepare('SELECT count(*) AS n FROM orders').get().n, 0);
  assert.equal(c.db.prepare('SELECT name FROM customers').get().name, 'untouched');
  assert.equal(readDocument(result.fixture.manifest).status, 'cleaned');
});

test('fixture authorization, exact environment and table allowlist are enforced before connection', async (t) => {
  const c = setup(t);
  for (const change of [
    (v) => { v.task.execution_policy.allowed = []; },
    (v) => { v.task.execution_policy.forbidden = ['test-data-create']; },
    (v) => { v.environment.database_mode = 'read-only'; },
    (v) => { v.environment.fixture_policy.environment = 'production'; },
    (v) => { v.environment.fixture_policy.target.database = 'another'; },
    (v) => { delete v.environment.fixture_policy.tables.customer; },
    (v) => { v.task.data_fixtures[0].rows[0].fixture_lease = 'business'; },
  ]) {
    const config = fixtureConfig(); change(config);
    await assert.rejects(withTaskFixtures({ ...c, ...config, connect: () => assert.fail('unauthorized connection'), execute: () => assert.fail('unauthorized execution') }), /FIXTURE/);
  }
});

test('a duplicate business key never replaces an existing row; partial inserts roll back', async (t) => {
  const c = setup(t);
  c.task.data_fixtures[0].rows.push({ id: 'existing', name: 'overwrite attempt' });
  await assert.rejects(withTaskFixtures({ ...c, execute: () => assert.fail('must not execute') }), /FIXTURE_EXECUTION_FAILED/);
  assert.equal(c.db.prepare('SELECT count(*) AS n FROM customers').get().n, 1);
  assert.equal(c.db.prepare('SELECT name FROM customers').get().name, 'untouched');
});

test('readiness failure and execution exceptions both clean owned rows', async (t) => {
  const c = setup(t);
  c.task.data_fixtures[1].checks[0].rowCount = 2;
  await assert.rejects(withTaskFixtures({ ...c, execute: () => assert.fail('must not execute') }), /FIXTURE_EXECUTION_FAILED/);
  c.task.data_fixtures[1].checks[0].rowCount = 1;
  await assert.rejects(withTaskFixtures({ ...c, execute: () => { throw new Error('test failure'); } }), /FIXTURE_EXECUTION_FAILED/);
  assert.equal(c.db.prepare('SELECT count(*) AS n FROM customers').get().n, 1);
  assert.equal(c.db.prepare('SELECT count(*) AS n FROM orders').get().n, 0);
});

test('cleanup failure leaves a recoverable manifest; retry is blocked until idempotent recovery', async (t) => {
  const c = setup(t);
  const failDelete = async (...args) => {
    const connection = await c.connect(...args), query = connection.query;
    connection.query = async (sql, params) => { if (sql.startsWith('DELETE')) throw new Error('simulated disconnect'); return query(sql, params); };
    return connection;
  };
  await assert.rejects(withTaskFixtures({ ...c, connect: failDelete, execute: async () => 'PASS' }), /FIXTURE_CLEANUP_FAILED/);
  const file = manifest(c.manifestDirectory);
  assert.equal(readDocument(file).status, 'cleanup-failed');
  await assert.rejects(withTaskFixtures({ ...c, execute: async () => {} }), /FIXTURE_RECOVERY_REQUIRED/);
  await recoverFixtures({ ...c, manifestFile: file });
  await recoverFixtures({ ...c, manifestFile: file });
  assert.equal(c.db.prepare('SELECT count(*) AS n FROM orders').get().n, 0);
  assert.equal(readDocument(file).status, 'cleaned');
});

test('overlapping run setup is locked and recovery refuses active process or changed target', async (t) => {
  const c = setup(t);
  await withTaskFixtures({ ...c, execute: async () => {
    await assert.rejects(withTaskFixtures({ ...c, execute: async () => {} }), /FIXTURE_RUN_LOCKED/);
    await assert.rejects(recoverFixtures({ ...c, manifestFile: manifest(c.manifestDirectory) }), /ACTIVE_PROCESS/);
  } });
  const file = manifest(c.manifestDirectory), m = readDocument(file);
  writeDocument(file, { ...m, lease: randomUUID(), target_hash: 'wrong' });
  await assert.rejects(recoverFixtures({ ...c, manifestFile: file }), /MANIFEST_MISMATCH/);
});

test('fixture definitions reject SQL identifiers and arbitrary mutations in readiness checks', () => {
  const { task, environment } = fixtureConfig();
  task.data_fixtures[0].table = 'customers; DELETE';
  assert.ok(fixtureDefinitionIssues(task.data_fixtures).length);
  task.data_fixtures[0].table = 'customer';
  task.data_fixtures[0].checks = [{ sql: 'DELETE FROM customers', rowCount: 0 }];
  assert.throws(() => fixturePlan(task, environment), /read-only SQL/);
});

test('database-generated primary keys feed dependent fixtures and remain isolated across runs', async (t) => {
  const c = setup(t);
  c.db.exec('CREATE TABLE generated_parents (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT, fixture_lease TEXT); CREATE TABLE generated_children (id INTEGER PRIMARY KEY AUTOINCREMENT, parent_id INTEGER REFERENCES generated_parents(id), fixture_lease TEXT);');
  c.environment.fixture_policy.tables = {
    parent: { name: 'generated_parents', lease_column: 'fixture_lease' },
    child: { name: 'generated_children', lease_column: 'fixture_lease' },
  };
  c.task.data_fixtures = [
    { id: 'parent', table: 'parent', generated_id: 'id', rows: [{ name: 'generated parent' }] },
    { id: 'child', table: 'child', generated_id: 'id', rows: [{ parent_id: '${FIXTURE:fixtures.parent.rows.0.id}' }] },
  ];
  const generated = [];
  for (let i = 0; i < 2; i++) {
    await withTaskFixtures({ ...c, execute: async ({ fixtures }) => {
      const child = c.db.prepare('SELECT * FROM generated_children').get();
      assert.equal(child.parent_id, fixtures.parent.rows[0].id);
      assert.equal(child.id, fixtures.child.rows[0].id);
      generated.push(child.id);
    } });
    assert.equal(c.db.prepare('SELECT count(*) AS n FROM generated_parents').get().n, 0);
  }
  assert.notEqual(generated[0], generated[1]);
});

test('invalid generated IDs fail validation or roll back without overwriting existing data', async (t) => {
  const c = setup(t);
  c.task.data_fixtures[0].generated_id = 'id';
  assert.ok(fixtureDefinitionIssues(c.task.data_fixtures).includes('generated_id cannot also be supplied in rows'));
  c.task.data_fixtures[0].generated_id = 'not_real';
  await assert.rejects(withTaskFixtures({ ...c, execute: () => assert.fail('must verify generated column') }), /FIXTURE_EXECUTION_FAILED/);
  assert.equal(c.db.prepare('SELECT count(*) AS n FROM customers').get().n, 1);
});
