'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const { randomUUID } = require('node:crypto');
const { ROOT, sha256File, readDocument, writeDocument } = require('../tools/common');
const { fixtureDatabase, fixtureConfig } = require('./helpers/fixture-database');
const { createTestTask } = require('../tools/test-task-state');
const { createRun, startAttempt, loadRun, recordRunFixtures } = require('../tools/run-state');
const { withTaskFixtures } = require('../tools/data-fixtures');
const { recoverRunFixtures } = require('../tools/run-fixture-recovery');

function setup(t) {
  const base = fixtureConfig(), database = fixtureDatabase();
  t.after(() => database.db.close());
  const ref = 'test/fixtures/cases.json';
  const created = createTestTask({ ...base.task, schema_version:1, test_task_id:`RECOVER-${randomUUID()}`, title:'Recovery test', status:'planned',
    case_source:{ kind:'file', ref, revision:`sha256:${sha256File(path.join(ROOT,ref))}` }, selection:{ mode:'all' },
    environment_ref:'local', actors:{ primary:{ account_profile:'anonymous' } }, data_refs:[] });
  const run = createRun({ taskFile:created.file });
  return { ...database, task:created.task, environment:base.environment, runFile:run.file, runId:run.run.run_id,
    manifestDirectory:path.join(path.dirname(run.file),'data-fixtures') };
}
async function leaveRows(c) {
  const failDelete = async (...args) => {
    const connection = await c.connect(...args), query = connection.query;
    connection.query = (sql, params) => { if (sql.startsWith('DELETE')) throw new Error('injected cleanup failure'); return query(sql,params); };
    return connection;
  };
  recordRunFixtures(c.runFile,{ status:'preparing' });
  await assert.rejects(withTaskFixtures({ ...c, connect:failDelete, execute:() => startAttempt(c.runFile,{ caseId:'contract_case_001' }) }), /CLEANUP_FAILED/);
}

test('Run recovery reconciles cleanup and unfinished attempts without replay; retry is idempotent', async (t) => {
  const c = setup(t); await leaveRows(c);
  const recovered = await recoverRunFixtures(c);
  assert.equal(recovered.status,'interrupted');
  assert.equal(recovered.summary.counts.ERROR,1);
  assert.equal(recovered.cleanup_status,'cleaned');
  assert.throws(() => startAttempt(c.runFile,{ caseId:'contract_case_001' }), /RECONCILIATION_REQUIRED/);
  await recoverRunFixtures(c);
  assert.equal(c.db.prepare('SELECT count(*) AS n FROM orders').get().n,0);
  assert.equal(c.db.prepare('SELECT name FROM customers').get().name,'untouched');
  assert.equal(loadRun(c.runFile).results.contract_case_001.attempts.length,1);
});

test('live fixture owner recovery is refused without altering its Run', async (t) => {
  const c = setup(t);
  await withTaskFixtures({ ...c, execute:async () => {
    const version = loadRun(c.runFile).state_version;
    await assert.rejects(recoverRunFixtures(c), /ACTIVE_PROCESS/);
    assert.equal(loadRun(c.runFile).state_version,version);
  } });
});

test('foreign Run manifest is rejected before opening a database connection', async (t) => {
  const c = setup(t); await leaveRows(c);
  const file = path.join(c.manifestDirectory,fs.readdirSync(c.manifestDirectory).find((f)=>f.endsWith('.json')));
  const original = readDocument(file);
  writeDocument(file,{ ...original, run_id:'unrelated-run' });
  await assert.rejects(recoverRunFixtures({ ...c, connect:()=>assert.fail('must validate ownership first') }), /MANIFEST_MISMATCH/);
  writeDocument(file,original);
  await recoverRunFixtures(c);
});

test('failed recovery remains an error with a retryable cleanup manifest', async (t) => {
  const c = setup(t); await leaveRows(c);
  await assert.rejects(recoverRunFixtures({ ...c, connect:async()=>{ throw new Error('offline'); } }), /offline/);
  assert.equal(loadRun(c.runFile).data_fixtures.status,'error');
  assert.equal(loadRun(c.runFile).summary.outcome,'ERROR');
  const file = path.join(c.manifestDirectory,fs.readdirSync(c.manifestDirectory).find((f)=>f.endsWith('.json')));
  assert.equal(readDocument(file).status,'cleanup-failed');
  await recoverRunFixtures(c);
});
