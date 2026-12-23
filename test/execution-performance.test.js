'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const { randomUUID } = require('node:crypto');
const { ROOT, sha256File, writeDocument } = require('../tools/common');
const { createTestTask } = require('../tools/test-task-state');
const state = require('../tools/run-state');
const { executeRun } = require('../tools/playwright-runner');
const { planBatch, executeBatchPlan } = require('../tools/case-batch');
const perf = require('../tools/execution-performance');

const sample = (case_id, execution = {mode:'read'}) => ({case_id, metadata:{execution}, actions:[]});
const ids = waves => waves.map(w => w.map(x => x.c.case_id));
test('batch rejects invalid plans, enforces barriers and bounded disjoint writes', () => {
  const write = (id,key) => sample(id,{mode:'write', isolated:true, resources:[key]});
  const batch = [sample('A'), sample('B'), sample('C',{}), write('D','x'),write('E','y'),write('F','X')];
  assert.deepEqual(ids(planBatch(batch)), [['A','B'],['C'],['D','E'],['F']]);
  assert.equal(planBatch(batch,{shared:true}).length,6);
  assert.equal(planBatch(batch,{concurrency:1}).length,6);
  assert.equal(planBatch([write('A','Foo'),write('B','foo')]).length,2);
  assert.equal(planBatch([sample('A',{mode:'write'}),sample('B')]).length,2);
  assert.throws(() => planBatch([{...sample('A'),actions:[{action:'click'}]}]), /READ_NOT_SAFE/);
  assert.throws(() => planBatch(batch,{concurrency:0}), /INVALID_CONCURRENCY/);
  const dependent = sample('X',{depends_on:['B']});
  assert.throws(() => planBatch([dependent]), /MISSING_BATCH/);
  assert.throws(() => planBatch([dependent,sample('B',{depends_on:['X']})]), /CYCLIC_BATCH/);
  assert.deepEqual(ids(planBatch([dependent,sample('B')])),[['B'],['X']]);
});

test('drain active workers before rejecting and never retry a failed worker', async () => {
  const order = [];
  await assert.rejects(executeBatchPlan(planBatch(['A','B','C'].map(id=>sample(id))), async c => {
    order.push(c.case_id);
    if (c.case_id === 'A') throw Error('uncertain');
    await new Promise(resolve=>setImmediate(resolve)); order.push('released');
  }), /uncertain/);
  assert.deepEqual(order,['A','B','released']);
});

function create() {
  const ref = `test/fixtures/batch-${randomUUID()}.json`;
  const cases = ['A','B','C'].map(id => ({...sample(id, id === 'C' ? {depends_on:['B']} : {mode:'read'}),
    title:id, steps:['check local page'], expected:id, actions:[
      {action:'goto',url:'data:text/html,<h1>A</h1>'},
      {action:'expect-text',selector:'h1',text:id,timeout:500}]}));
  writeDocument(path.join(ROOT,ref),{cases});
  const task = createTestTask({schema_version:1, test_task_id:`BATCH-${randomUUID()}`, title:'offline batch',status:'planned',
    case_source:{kind:'file',ref,revision:`sha256:${sha256File(path.join(ROOT,ref))}`},selection:{mode:'all',case_ids:[]},
    actors:{primary:{account_profile:'anonymous'}},environment_ref:'offline',execution_policy:{allowed:[], forbidden:[]},data_refs:[]});
  return state.createRun({taskFile:task.file}).file;
}

test('sibling completion cannot erase a dispatched checkpoint or permit automatic replay', async () => {
  const file = create();
  state.startAttempt(file,{caseId:'A'}); state.startAttempt(file,{caseId:'B'});
  state.updateCheckpoint(file,{caseId:'A',checkpoint:'action_dispatched',stepIndex:3});
  const progress = state.updateCheckpoint(file,{caseId:'B',checkpoint:'effect_confirmed'});
  assert.equal(progress.active_cursors.length,2);
  state.finishAttempt(file,{caseId:'B',outcome:'PASS'});
  const interrupted = state.interruptRun(file,'simulation');
  assert.equal(interrupted.cursor.step_index,3);
  assert.equal(interrupted.cursor.reconcile_required,true);
  await assert.rejects(executeRun({runFile:file,deferNotification:true}),/RECONCILIATION_REQUIRED/);
  assert.equal(state.loadRun(file).results.A.attempts.length,1);
});

test('offline parallel execution produces evidence, blocked dependency and performance reports', async () => {
  const file = create(), dir = path.dirname(file);
  const preview = await executeRun({runFile:file,dryRun:true});
  assert.deepEqual(preview.batch_plan,[['A','B'],['C']]);
  const result = await executeRun({runFile:file,deferNotification:true});
  assert.deepEqual(result.results.map(r=>r.outcome),['PASS','FAIL','BLOCKED']);
  const saved = state.loadRun(file);
  assert.equal(saved.cursor,null);
  assert.equal(saved.results.C.attempts[0].actual.message,'DEPENDENCY_NOT_PASSED');
  for (const id of ['A','B']) {
    const attempt = saved.results[id].attempts[0];
    assert.ok(attempt.evidence.length && attempt.evidence.every(ref=>fs.existsSync(path.join(ROOT,ref))));
  }
  const analysis = perf.analysis(dir);
  assert.equal(analysis.totals.find(t=>t.stage==='browser.start').count,1);
  assert.equal(analysis.cases.length,2);
  assert.ok(analysis.slow.every((r,i,a)=>!i || a[i-1].ms >= r.ms));
  for (const f of ['report.md','index.html']) assert.match(fs.readFileSync(path.join(dir,f),'utf8'),/最慢步骤/);
  const digest = sha256File(result.report_file);
  require('../tools/run-report').writeRunReport(file);
  assert.equal(sha256File(result.report_file), digest, 'telemetry must not change delivery idempotency');
  fs.appendFileSync(path.join(dir,'performance.jsonl'),'{');
  assert.equal(perf.analysis(dir).invalid,1);
});
