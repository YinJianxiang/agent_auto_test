'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { buildKnowledgeDrivenCases } = require('../tools/knowledge-case-planner');
const { actionValidationIssues } = require('../tools/action-contract');

test('knowledge planner expands browser controls, tables, filters, exports and negative cases', () => {
  const source = { cases: [{ case_id: 'REQ-001', title: '业务规则', steps: ['核对规则'], expected: '规则正确', actions: [] }] };
  const knowledge = { facts: { browser_observations: [{
    system: 'dasheng', title: '系统', route: '#/demo', url: 'http://test/#/demo', navigation: { handoff_required: true },
    controls: [{ label: '日期', type: 'date' }, { label: 'ROI', type: 'range-input' }, { label: '查询', type: 'button' }],
    tables: [{ id: 'report', label: '报表', columns: ['日期', 'ROI'] }],
  }] } };
  const result = buildKnowledgeDrivenCases(source, knowledge, { target_system: 'dasheng' }, 'dasheng');
  assert.equal(result.summary.requirement_authored, 1);
  assert.ok(result.summary.total > 20);
  assert.ok(result.summary.by_dimension.export >= 3);
  assert.ok(result.summary.by_dimension.negative >= 5);
  assert.ok(result.cases.some((item) => item.title.includes('下限大于上限')));
  assert.ok(result.cases.some((item) => item.title.includes('导出数据与页面一致')));
  assert.deepEqual(result.cases.flatMap((item) => actionValidationIssues(item.actions || [])), []);
});
