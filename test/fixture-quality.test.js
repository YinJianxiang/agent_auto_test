'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { fixtureDatabase, fixtureConfig } = require('./helpers/fixture-database');
const { fixturePlan, withTaskFixtures, recoverFixtures } = require('../tools/data-fixtures');

test('local manifest retains baseline, generated samples and verified cleanup after execution failure', async t => {
  const c = setup(t);
  delete c.environment.fixture_policy.readiness_mode;
  await assert.rejects(withTaskFixtures({ ...c, execute: async () => { throw Error('BUSINESS_RESULT_MISSING'); } }), /FIXTURE_EXECUTION_FAILED/);
  const file = path.join(c.manifestDirectory, fs.readdirSync(c.manifestDirectory).find(name => name.endsWith('.json')));
  const manifest = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.equal(manifest.status, 'cleaned');
  assert.equal(manifest.failure_code, 'BUSINESS_RESULT_MISSING');
  assert.equal(manifest.cleanup.remaining_rows, 0);
  assert.equal(manifest.data_snapshot.project.baseline.copied_values.id, '234567890');
  assert.equal(manifest.data_snapshot.project.rows[0].id, '345678901');
  assert.equal(manifest.data_snapshot.project.rows[0].account, '123456789');
  assert.equal(manifest.data_snapshot.project.writer_verified, true);
  assert.equal(c.db.prepare('SELECT COUNT(*) n FROM projects').get().n, 1);
  c.environment.fixture_policy.tables.project.references[0].where.active = 0;
  let connected = false;
  await assert.rejects(recoverFixtures({ ...c, manifestFile: file, connect: async () => { connected = true; } }), /MANIFEST_MISMATCH/);
  assert.equal(connected, false);
});

function setup(t) {
  const { db, connect } = fixtureDatabase(), config = fixtureConfig();
  const manifestDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'quality-fixtures-'));
  t.after(() => { db.close(); fs.rmSync(manifestDirectory, { recursive: true, force: true }); });
  db.exec(`CREATE TABLE accounts(id TEXT PRIMARY KEY, active INTEGER);
    INSERT INTO accounts VALUES ('123456789',1);
    CREATE TABLE projects(id TEXT PRIMARY KEY, account TEXT, owner TEXT, amount NUMERIC, fixture_lease TEXT);
    INSERT INTO projects VALUES ('234567890','123456789','current-user',1.25,'business');`);
  config.environment.fixture_policy.tables = { project: { name: 'projects', lease_column: 'fixture_lease',
    quality: 'business-like', mutable_columns: ['id', 'amount'], unique_columns: ['id'],
    constraints: { id: { format: 'positive-integer' }, account: { format: 'positive-integer' } },
    references: [{ table: 'accounts', columns: { account: 'id' }, where: { active: 1 } }],
    required_readers: ['business'] } };
  config.environment.fixture_policy.readers = { business: { ...config.environment.database } };
  config.environment.fixture_policy.readiness_mode = 'business-readers';
  config.task.data_fixtures = [{ id: 'project', table: 'project', baseline: { where: { id: '234567890' } },
    rows: [{ id: '345678901', amount: 7.50 }],
    checks: [{ reader: 'business', sql: 'SELECT id FROM projects WHERE id = ? AND account = ? AND amount = ?',
      params: ['345678901', '123456789', 7.50], rowCount: 1 }] }];
  return { ...config, db, connect, manifestDirectory, runId: 'quality-run' };
}

test('business-like plans reject missing baseline, reader coverage and negative identifiers before connecting', t => {
  for (const mutate of [c => { delete c.task.data_fixtures[0].baseline; },
    c => { c.task.data_fixtures[0].checks = []; },
    c => { c.task.data_fixtures[0].rows[0].id = '-20261027001'; }]) {
    const c = setup(t); mutate(c);
    assert.throws(() => fixturePlan(c.task, c.environment), /FIXTURE_QUALITY/);
  }
});

test('business-like fixtures clone a valid baseline, keep account/owner and verify the declared reader', async t => {
  const c = setup(t); let readerChecks = 0, executed = false;
  const result = await withTaskFixtures({ ...c, connect: async options => {
    const connection = await c.connect(options), query = connection.query;
    connection.query = async (sql, params) => { if (sql.includes('amount = ?')) readerChecks++; return query(sql, params); };
    return connection;
  }, execute: async ({ fixtures }) => {
    executed = true; assert.equal(readerChecks, 1);
    assert.equal(fixtures.project.rows[0].account, '123456789');
    assert.equal(fixtures.project.rows[0].owner, 'current-user');
    assert.equal(fixtures.project.rows[0].amount, 7.50);
  } });
  assert.equal(executed, true); assert.equal(result.fixture.status, 'cleaned');
  assert.equal(c.db.prepare('SELECT COUNT(*) n FROM projects').get().n, 1);
});

test('black-box fixtures execute without replica readers or internal checks',async t=>{
  const c=setup(t);c.environment.fixture_policy.require_business_quality=true;
  delete c.environment.fixture_policy.tables.project.required_readers;
  delete c.environment.fixture_policy.readers;
  c.task.data_fixtures[0].checks=[];let executed=false;
  await withTaskFixtures({...c,execute:async({fixtures})=>{executed=true;assert.equal(fixtures.project.rows[0].amount,7.5);}});
  assert.equal(executed,true);assert.equal(c.db.prepare('SELECT COUNT(*) n FROM projects').get().n,1);
});

test('direct database is the default and never connects legacy named readers',async t=>{
  const c=setup(t);delete c.environment.fixture_policy.readiness_mode;
  delete c.environment.fixture_policy.readers;let executed=false;
  const plan=fixturePlan(c.task,c.environment);
  assert.equal(plan.readiness_mode,'direct-database');
  assert.deepEqual(plan.skipped_reader_checks,[{fixture_id:'project',reader:'business'}]);
  await withTaskFixtures({...c,connect:async options=>{
    assert.equal(options.host,c.environment.database.host);return c.connect(options);
  },execute:async({fixtures})=>{executed=true;assert.equal(fixtures.project.rows[0].amount,7.5);}});
  assert.equal(executed,true);assert.equal(c.db.prepare('SELECT COUNT(*) n FROM projects').get().n,1);
});

test('direct database mode still enforces writer checks and rejects unknown modes',async t=>{
  const c=setup(t);c.environment.fixture_policy.readiness_mode='direct-database';
  c.task.data_fixtures[0].checks.push({sql:'SELECT id FROM projects WHERE id = ?',params:['missing'],rowCount:1});let executed=false;
  await assert.rejects(withTaskFixtures({...c,execute:async()=>{executed=true;}}),/FIXTURE_EXECUTION_FAILED/);
  assert.equal(executed,false);
  c.environment.fixture_policy.readiness_mode='typo';assert.throws(()=>fixturePlan(c.task,c.environment),/READINESS_MODE_INVALID/);
});

test('invalid account, unauthorized baseline changes and colliding IDs prevent business actions', async t => {
  for (const [mutate, expected] of [[c => c.db.exec('DELETE FROM accounts'), /REFERENCE_MISSING/],
    [c => { c.task.data_fixtures[0].rows[0].account = '999999999'; }, /BASELINE_CHANGE_NOT_ALLOWED/],
    [c => { c.task.data_fixtures[0].rows[0].id = '234567890'; }, /IDENTIFIER_COLLISION/]]) {
    const c = setup(t); mutate(c); let executed = false;
    await assert.rejects(withTaskFixtures({ ...c, execute: async () => { executed = true; } }), e => {
      assert.match(e.message + ' ' + e.cause?.message, expected); return true;
    });
    assert.equal(executed, false);
    assert.equal(c.db.prepare('SELECT COUNT(*) n FROM projects').get().n, 1);
  }
});

test('database-generated positive IDs work with a cloned baseline', async t => {
  const c=setup(t);c.db.exec("CREATE TABLE generated_projects(id INTEGER PRIMARY KEY AUTOINCREMENT, account TEXT, owner TEXT, amount NUMERIC, fixture_lease TEXT); INSERT INTO generated_projects VALUES(1,'123456789','current-user',1.25,'business')");
  c.environment.fixture_policy.tables.project.name='generated_projects';
  Object.assign(c.task.data_fixtures[0],{generated_id:'id',baseline:{where:{id:1}},rows:[{amount:7.5}],checks:[{reader:'business',sql:'SELECT id FROM generated_projects WHERE fixture_lease = ? AND amount = ?',params:['${FIXTURE:lease}',7.5],rowCount:1}]});
  await withTaskFixtures({...c,execute:async({fixtures})=>{assert.equal(fixtures.project.rows[0].id,2);assert.equal(fixtures.project.rows[0].account,'123456789');}});
});

test('writer visibility does not satisfy a reader that cannot see committed data', async t => {
  const c = setup(t); c.environment.fixture_policy.readers.business.host = 'reader'; let executed = false;
  await assert.rejects(withTaskFixtures({ ...c, connect: async options => {
    if (options.host === 'reader') return { query: async () => [[]], end: async () => {} };
    return c.connect(options);
  }, execute: async () => { executed = true; } }), /FIXTURE_EXECUTION_FAILED/);
  assert.equal(executed, false);
  assert.equal(c.db.prepare('SELECT COUNT(*) n FROM projects').get().n, 1);
});

test('a required business policy cannot silently fall back to synthetic fixtures or an undeclared reader', t => {
  const c=setup(t);c.environment.fixture_policy.require_business_quality=true;
  delete c.environment.fixture_policy.tables.project.quality;
  assert.throws(()=>fixturePlan(c.task,c.environment),/BUSINESS_CONTRACT_REQUIRED/);
  c.environment.fixture_policy.tables.project.quality='business-like';
  c.task.data_fixtures[0].checks[0].reader='unknown';
  assert.throws(()=>fixturePlan(c.task,c.environment),/READER_CHECK_REQUIRED/);
});

test('missing baseline and nonexistent overridden account fail for their actual reasons before insertion',async t=>{
  for(const [change,expected] of [
    [c=>{c.task.data_fixtures[0].baseline.where.id='missing';},/BASELINE_NOT_UNIQUE_OR_MISSING/],
    [c=>{c.environment.fixture_policy.tables.project.mutable_columns.push('account');c.task.data_fixtures[0].rows[0].account='999999999';},/REFERENCE_MISSING_OR_AMBIGUOUS/]
  ]){
    const c=setup(t);change(c);let executed=false;
    await assert.rejects(withTaskFixtures({...c,execute:async()=>{executed=true;}}),e=>{assert.match(e.cause?.message||e.message,expected);return true;});
    assert.equal(executed,false);assert.equal(c.db.prepare('SELECT COUNT(*) n FROM projects').get().n,1);
  }
});

test('a cloned tenant is checked before insertion even when not supplied in overrides',async t=>{
  const c=setup(t),table=c.environment.fixture_policy.tables.project;
  table.tenant_column='owner';table.tenant_value='different-tenant';let executed=false;
  await assert.rejects(withTaskFixtures({...c,execute:async()=>{executed=true;}}),e=>{assert.match(e.cause?.message||e.message,/FIXTURE_TENANT_MISMATCH/);return true;});
  assert.equal(executed,false);assert.equal(c.db.prepare('SELECT COUNT(*) n FROM projects').get().n,1);
});
