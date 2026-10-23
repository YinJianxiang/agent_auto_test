'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { buildBusinessCasePlan } = require('../tools/business-case-planner');

test('orders module checks before a business flow and preserves concrete data needs', () => {
  const source = { cases: [
    { case_id: 'FLOW', title: '创建', steps: ['提交'], expected: '成功', actions: [], metadata: { case_layer: 'flow' } },
    { case_id: 'MODULE', title: '配置', steps: ['保存'], expected: '配置正确', actions: [],
      metadata: { case_layer: 'module', required_assets: ['授权账户'] } },
  ] };
  const plan = buildBusinessCasePlan(source, null, {}, 'demo');
  assert.deepEqual(plan.cases.map(item => item.case_id), ['MODULE', 'FLOW']);
  assert.deepEqual(plan.cases[0].metadata.required_assets,
    ['授权账户', 'action binding', 'business assertion binding']);
});

test('rule inventory does not count a flow check as module coverage', () => {
  const source = { cases: [
    { case_id: 'FLOW', title: '创建', steps: ['提交'], expected: '成功', actions: [], metadata: { case_layer: 'flow' } },
    { case_id: 'MODULE', title: '配置', steps: ['保存'], expected: '正确', actions: [], metadata: { case_layer: 'module' } },
  ], requirement_rules: [
    { id: 'R1', module: '配置', expected: '字段保存', evidence_refs: [{ file: 'req.md', line: 1 }], case_ids: ['MODULE', 'FLOW'] },
    { id: 'R2', module: '配置', expected: '另一个字段保存', evidence_refs: [{ file: 'req.md', line: 2 }], case_ids: ['FLOW'] },
    { id: 'R3', module: '配置', expected: '第三个字段保存', evidence_refs: [{ file: 'req.md', line: 3 }], case_ids: ['missing'] },
    { id: 'R4', module: '配置', expected: '附件内容', evidence_refs: [{ file: 'req.md', line: 4 }], blocked_reason: '附件不可读' },
    { id: 'R5', module: '流程', layer: 'flow', expected: '创建成功', evidence_refs: [{ file: 'req.md', line: 5 }], case_ids: ['FLOW'] },
  ] };
  const coverage = buildBusinessCasePlan(source, null, {}, 'demo').rule_coverage;
  assert.equal(coverage.status, 'gaps-found');
  assert.deepEqual(coverage.counts, { 'module-planned': 1, 'flow-planned': 1, blocked: 1, uncovered: 1, 'invalid-reference': 1 });
  assert.equal(coverage.rules[1].status, 'uncovered');
  assert.deepEqual(coverage.rules[2].missing_case_ids, ['missing']);
});
