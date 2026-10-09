'use strict';
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { fork } = require('node:child_process');
const { once } = require('node:events');
const mysql = require('mysql2/promise');
const { ROOT, readDocument, writeDocument, sha256File } = require('../tools/common');
const { createTestTask, loadTestTask } = require('../tools/test-task-state');
const { createRun, startAttempt, loadRun, recordRunFixtures } = require('../tools/run-state');
const { withTaskFixtures, fixturePlan } = require('../tools/data-fixtures');
const { recoverRunFixtures } = require('../tools/run-fixture-recovery');
const { loadEnvFile } = require('../tools/integrations/tapd');

async function childMain(bundleFile) {
  loadEnvFile();
  const b = readDocument(bundleFile), task = loadTestTask(b.taskFile);
  recordRunFixtures(b.runFile, { status:'preparing', directory:b.manifestDirectory });
  await withTaskFixtures({ task, environment:b.environment, manifestDirectory:b.manifestDirectory, runId:loadRun(b.runFile).run_id,
    execute: async ({ fixtures }) => {
      startAttempt(b.runFile, { caseId:'contract_case_001' });
      process.send({ ready:true, lease:fixtures.dramas.lease });
      await new Promise(() => { setInterval(() => {}, 1000); });
    } });
}

async function main() {
  loadEnvFile();
  const stamp = String(Date.now());
  const directory = path.join(ROOT, '.test-workbench', 'reports', 'fixture-crash', stamp);
  const environment = readDocument(path.join(ROOT, 'environments/drama-fixture-test.json'));
  const date = new Intl.DateTimeFormat('en-CA', { timeZone:'Asia/Shanghai', year:'numeric', month:'2-digit', day:'2-digit' }).format(new Date());
  const rows = require('./create-drama-fixture-task').build(date).rows;
  const ref = 'test/fixtures/cases.json';
  const created = createTestTask({ schema_version:1, test_task_id:`CRASH-TEST-${stamp}`, title:'Fixture crash recovery', status:'planned',
    case_source:{ kind:'file', ref, revision:`sha256:${sha256File(path.join(ROOT, ref))}` }, selection:{ mode:'all' },
    environment_ref:'drama-fixture-test', actors:{ primary:{ account_profile:'anonymous' } }, data_refs:[],
    execution_policy:{ allowed:['test-data-create','direct-db-write','db-read'], forbidden:[] },
    data_fixtures:[{ id:'dramas', table:'report', rows }] });
  const run = createRun({ taskFile:created.file });
  const manifestDirectory = path.join(path.dirname(run.file), 'data-fixtures');
  const bundleFile = path.join(directory, 'bundle.json');
  writeDocument(bundleFile, { taskFile:created.file, runFile:run.file, manifestDirectory, environment });
  const plan = fixturePlan(created.task, environment);
  const db = await mysql.createConnection(plan.connection);
  const count = async (lease) => Number((await db.execute('SELECT COUNT(*) AS n FROM ad_book_needle_report WHERE deploy_group = ?', [lease]))[0][0].n);
  const report = { scope:'Real MySQL; forced child-process termination after committed fixtures and started Run attempt; no business UI actions', run_file:run.file, outcome:'ERROR' };
  let child, exitPromise;
  try {
    await withTaskFixtures({ task:created.task, environment, manifestDirectory:path.join(directory,'control'), runId:'control',
      execute: async ({ fixtures }) => {
        const control = fixtures.dramas.lease;
        child = fork(__filename, ['--child', bundleFile], { stdio:['ignore','ignore','ignore','ipc'], windowsHide:true });
        exitPromise = once(child,'exit');
        const ready = await new Promise((resolve,reject) => {
          const timeout = setTimeout(() => reject(new Error('CHILD_PREPARATION_TIMEOUT')), 30000);
          child.once('message', (msg) => { clearTimeout(timeout); resolve(msg); });
          child.once('exit', () => { clearTimeout(timeout); reject(new Error('CHILD_EXIT_BEFORE_READY')); });
          child.once('error', (e) => { clearTimeout(timeout); reject(e); });
        });
        assert.equal(ready.ready, true);
        report.lease = ready.lease;
        report.before_kill_rows = await count(ready.lease);
        assert.equal(report.before_kill_rows,4);
        await assert.rejects(recoverRunFixtures({ runFile:run.file, environment }), /ACTIVE_PROCESS/);
        report.active_owner_protected = true;
        child.kill('SIGKILL'); await exitPromise;
        assert.equal(await count(ready.lease),4, 'kill must leave committed rows for recovery');
        await assert.rejects(withTaskFixtures({ task:created.task, environment, manifestDirectory, runId:run.run.run_id,
          execute:() => assert.fail('must not replay') }), /FIXTURE_RUN_LOCKED/);
        report.replay_blocked = true;
        report.recovery = await recoverRunFixtures({ runFile:run.file, environment });
        await recoverRunFixtures({ runFile:run.file, environment });
        report.remaining_owned_rows = await count(ready.lease);
        report.control_rows_after_recovery = await count(control);
        assert.equal(report.remaining_owned_rows,0);
        assert.equal(report.control_rows_after_recovery,4);
        const final = loadRun(run.file);
        assert.equal(final.status,'interrupted');
        assert.equal(final.summary.counts.ERROR,1);
        assert.equal(final.cursor.reconcile_required,true);
        assert.throws(() => startAttempt(run.file, { caseId:'contract_case_001' }), /RECONCILIATION_REQUIRED/);
        report.idempotent_recovery = true;
        report.unsafe_resume_blocked = true;
      } });
    report.outcome = 'PASS';
  } finally {
    if (child && child.exitCode === null && child.signalCode === null) { child.kill('SIGKILL'); await exitPromise; }
    // Always attempt ownership-based cleanup even if an assertion failed.
    if (fs.existsSync(manifestDirectory) && fs.readdirSync(manifestDirectory).some((f) => f.endsWith('.json'))) {
      await recoverRunFixtures({ runFile:run.file, environment }).catch((error) => { report.outcome='ERROR'; report.cleanup_error=error.message; });
    }
    await db.end();
    writeDocument(path.join(directory,'report.json'),report);
    console.log(JSON.stringify({ report_file:path.join(directory,'report.json'), ...report },null,2));
  }
  if (report.outcome !== 'PASS') process.exitCode=1;
}
(process.argv[2] === '--child' ? childMain(process.argv[3]) : main()).catch((e) => { console.error(e.code || e.message); process.exitCode=1; });
