'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { ROOT, sha256File, writeDocument } = require('../tools/common');
const { createTestTask } = require('../tools/test-task-state');
const { createRun, startAttempt, finishAttempt, completeRun, loadRun, recordRunFixtures } = require('../tools/run-state');
const { executeRun } = require('../tools/playwright-runner');

function setup() {
  const ref = 'test/fixtures/run-completion.json';
  const task = createTestTask({ schema_version: 1, test_task_id: `COMPLETION-${randomUUID()}`,
    title: 'Run completion verification', status: 'planned',
    case_source: { kind: 'file', ref, revision: `sha256:${sha256File(path.join(ROOT, ref))}` },
    selection: { mode: 'all', case_ids: [] }, environment_ref: 'test-210',
    actors: { primary: { account_profile: 'anonymous' } },
    execution_policy: { allowed: [], forbidden: [] }, data_refs: [] });
  return createRun({ taskFile: task.file });
}
function finish(file, caseId, outcome) {
  const { attempt } = startAttempt(file, { caseId });
  finishAttempt(file, { caseId, attemptId: attempt.attempt_id, outcome });
}

test('empty and partial runs cannot complete; remaining cases stay explicit', () => {
  const { file } = setup();
  assert.throws(() => completeRun(file), /RUN_CASES_INCOMPLETE/);
  finish(file, 'A', 'PASS');
  assert.throws(() => completeRun(file), /RUN_CASES_INCOMPLETE/);
  const partial = completeRun(file, { allowPartial: true });
  assert.equal(partial.status, 'running');
  assert.equal(partial.summary.counts.NOT_RUN, 1);
  assert.equal(partial.summary.outcome, 'INCOMPLETE');
  finish(file, 'B', 'PASS');
  assert.equal(completeRun(file).summary.outcome, 'PASS');
});

test('finished runs distinguish failures, blocked data, skipped and errors from PASS', () => {
  for (const [outcome, expected] of [['FAIL','FAIL'], ['NO_DATA','BLOCKED'], ['BLOCKED','BLOCKED'], ['SKIPPED','SKIPPED'], ['ERROR','ERROR']]) {
    const { file } = setup();
    finish(file, 'A', 'PASS'); finish(file, 'B', outcome);
    const run = completeRun(file);
    assert.equal(run.status, 'completed');
    assert.equal(run.summary.outcome, expected);
    assert.equal(run.summary.counts[outcome], 1);
  }
});

test('unfinished retry supersedes old PASS and prevents completion', () => {
  const { file } = setup();
  finish(file, 'A', 'PASS'); finish(file, 'B', 'PASS');
  startAttempt(file, { caseId: 'A' });
  assert.equal(loadRun(file).summary.counts.IN_PROGRESS, 1);
  assert.throws(() => completeRun(file), /ATTEMPT_INCOMPLETE/);
  finishAttempt(file, { caseId: 'A', outcome: 'FAIL' });
  assert.equal(completeRun(file).summary.outcome, 'FAIL');
});

test('pending or failed fixture cleanup cannot produce a successful run', () => {
  const { file } = setup();
  finish(file, 'A', 'PASS'); finish(file, 'B', 'PASS');
  recordRunFixtures(file, { status: 'preparing' });
  assert.throws(() => completeRun(file), /RUN_FIXTURE_CLEANUP_REQUIRED/);
  assert.equal(loadRun(file).summary.outcome, 'INCOMPLETE');
  recordRunFixtures(file, { status: 'error' });
  assert.equal(loadRun(file).status, 'error');
  assert.equal(loadRun(file).summary.outcome, 'ERROR');
  assert.throws(() => completeRun(file), /RUN_NOT_COMPLETABLE/);
});

test('unresolved side effects prevent completion even with finished results', () => {
  const { file } = setup();
  finish(file, 'A', 'PASS'); finish(file, 'B', 'PASS');
  const run = loadRun(file);
  run.cursor = { reconcile_required: true };
  writeDocument(file, run);
  assert.throws(() => completeRun(file), /RUN_RECONCILIATION_REQUIRED/);
});

test('real browser runner preserves partial status then completes remaining case', async () => {
  const { file } = setup();
  const partial = await executeRun({ runFile: file, caseId: 'A' });
  assert.equal(partial.status, 'running');
  assert.equal(partial.summary.counts.PASS, 1);
  assert.equal(partial.summary.case_outcomes.B, 'NOT_RUN');
  const final = await executeRun({ runFile: file, caseId: 'B' });
  assert.equal(final.status, 'completed');
  assert.equal(final.summary.outcome, 'PASS');
  const saved=loadRun(file);
  for(const id of ['A','B']) {
    const attempt=saved.results[id].attempts.at(-1);
    assert.equal(attempt.actual.step_evidence.at(-1).kind,'final');
    assert.ok(attempt.evidence.at(-1).endsWith('.final.png'));
    assert.equal(new Set(attempt.evidence).size,attempt.evidence.length);
    assert.ok(attempt.evidence.every(ref=>require('node:fs').existsSync(path.join(ROOT,ref))));
  }
});
