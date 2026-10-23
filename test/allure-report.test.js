'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { resultModel } = require('../tools/allure-report');

const testCase = { case_id: 'A', title: 'Rule check', module: 'Module', expected: 'Business result', actions: [{ action: 'goto' }, { action: 'expect-text' }, { action: 'click' }] };
const passed = { outcome: 'PASS', started_at: '2026-10-13T01:00:00Z', completed_at: '2026-10-13T01:00:01Z', actual: {} };

test('Allure distinguishes partial business verification and unexecuted blockers from execution PASS', () => {
  const partial = resultModel({ testCase, attempt: passed, sourceVerified: true, assessment: { status: 'partial', reason: 'Boundary oracle pending' } });
  assert.equal(partial.status, 'broken');
  assert.match(partial.statusDetails.message, /PARTIAL_VERIFICATION/);
  assert.ok(partial.parameters.some(p => p.name === '执行结果' && p.value === 'PASS'));
  const blocked = resultModel({ testCase, assessment: { status: 'blocked', reason: 'Missing test data' } });
  assert.equal(blocked.status, 'skipped');
  assert.equal(blocked.start, undefined);
  assert.equal(blocked.steps.length, 0);
  assert.throws(() => resultModel({ testCase, attempt: { ...passed, outcome: 'FAIL' }, assessment: { status: 'passed' } }), /BUSINESS_PASS_REQUIRES_EXECUTION_PASS/);
});

test('Allure failure marks later actions skipped and mismatched source uses only recorded evidence', () => {
  const attempt = { ...passed, outcome: 'FAIL', actual: { failed_step: 1, step_evidence: [{ index: 1, action: 'expect-text', kind: 'failure' }] } };
  const result = resultModel({ testCase, attempt, sourceVerified: true });
  assert.deepEqual(result.steps.map(step => step.status), ['passed', 'failed', 'skipped']);
  const stale = resultModel({ testCase, attempt, sourceVerified: false });
  assert.equal(stale.steps.length, 1);
  assert.match(stale.description, /原文件版本不匹配/);
});

test('explicit partial scope narrows observation PASS and preserves dependency failure details', () => {
  const observation = { ...testCase, metadata: { verification: { level: 'observation' } } };
  const partial = resultModel({ testCase: observation, attempt: passed, sourceVerified: true,
    assessment: { status: 'partial', reason: 'Only query filtering observed; business semantics pending' } });
  assert.equal(partial.status, 'broken');
  assert.match(partial.statusDetails.message, /Only query filtering observed/);
  const failure = resultModel({ testCase: observation, attempt: { ...passed, outcome: 'FAIL' }, sourceVerified: true,
    assessment: { status: 'not-evaluated', reason: 'Upstream service returned 403' } });
  assert.equal(failure.status, 'failed');
  assert.match(failure.statusDetails.message, /403/);
  const claimedPass = resultModel({ testCase: observation, attempt: passed, sourceVerified: true,
    assessment: { status: 'passed' } });
  assert.ok(claimedPass.parameters.some(p => p.name === '业务判定' && p.value === '业务覆盖未评估'));
});
