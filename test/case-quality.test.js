'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { assessCaseQuality } = require('../tools/case-quality');
const { buildKnowledgeDrivenCases } = require('../tools/knowledge-case-planner');

test('distinguishes action completion, presentation checks and ordered column assertions', () => {
  const report = assessCaseQuality({ cases: [
    { case_id: 'draft', actions: [] },
    { case_id: 'click', actions: [{ action: 'click', selector: 'button' }] },
    { case_id: 'weak', expected: '字段顺序正确', actions: [{ action: 'expect-text', selector: 'body', text: '金额' }] },
    { case_id: 'strong', expected: '字段顺序正确', actions: [{ action: 'expect-table-columns', selector: 'table', columns: ['金额'] }] },
    { case_id: 'api', actions: [{ action: 'api-request', expectStatus: 200 }] },
    { case_id: 'custom', actions: [{ action: 'expect-url', includes: '/' }, { action: 'inspect-workbook', mode: 'headers' }] },
  ] });
  assert.equal(report.summary.with_explicit_assertions, 4);
  assert.deepEqual(report.cases[1].issues, ['NO_EXPLICIT_ASSERTION']);
  assert.ok(report.cases[2].issues.includes('COLUMN_ORDER_NOT_ASSERTED'));
  assert.deepEqual(report.cases[3].issues, []);
  assert.deepEqual(report.cases[5].issues, []);
});

test('unrelated system observation cannot become target system evidence', () => {
  const result = buildKnowledgeDrivenCases({}, { facts: { browser_observations: [{ system: 'other', controls: [{ label: '外系统专属字段' }] }] } }, {}, 'target');
  assert.equal(result.observation, null);
  assert.ok(!JSON.stringify(result.cases).includes('外系统专属字段'));
});
