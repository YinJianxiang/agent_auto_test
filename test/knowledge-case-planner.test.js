'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { buildKnowledgeDrivenCases } = require('../tools/knowledge-case-planner');
const { actionValidationIssues } = require('../tools/action-contract');

test('knowledge planner keeps observed smoke checks and asks for rules without inventing business defaults', () => {
  const source = { cases: [{ case_id: 'REQ-001', title: '业务规则', steps: ['核对规则'], expected: '规则正确', actions: [] }] };
  const knowledge = { facts: { browser_observations: [{
    system: 'dasheng', title: '系统', route: '#/demo', url: 'http://test/#/demo', navigation: { handoff_required: true },
    controls: [{ label: '日期', type: 'date' }, { label: 'ROI', type: 'range-input' }, { label: '查询', type: 'button' }],
    tables: [{ id: 'report', label: '报表', columns: ['日期', 'ROI'] }],
  }] } };
  const result = buildKnowledgeDrivenCases(source, knowledge, { target_system: 'dasheng' }, 'dasheng');
  assert.equal(result.summary.requirement_authored, 1);
  assert.equal(result.summary.total, 6);
  assert.equal(result.cases[0].expected, '规则正确');
  assert.ok(result.cases.slice(1).every(item => item.metadata.verification.level === 'smoke'));
  assert.ok(!result.cases.some(item => /三个业务表格|数字类型|单日数据|无权限角色/.test(item.expected)));
  assert.equal(result.summary.by_dimension.export, undefined);
  assert.ok(result.review_points.some(item => item.subject === 'ROI'));
  const ambiguous = buildKnowledgeDrivenCases(source, { facts: { browser_observations: [knowledge.facts.browser_observations[0],
    { ...knowledge.facts.browser_observations[0], route: '#/other' }] } }, {}, 'dasheng');
  assert.equal(ambiguous.observation, null);
  assert.equal(ambiguous.cases.length, 1);
  assert.deepEqual(result.cases.flatMap((item) => actionValidationIssues(item.actions || [])), []);
});
