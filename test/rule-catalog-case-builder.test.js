'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { buildCasesFromRuleCatalog } = require('../tools/rule-catalog-case-builder');

test('regenerates module cases before one flow and replaces legacy case mapping', () => {
  const rules = [
    { id: 'R-1', module: '模块', expected: '条件一', case_ids: ['OLD-001'] },
    { id: 'R-2', module: '发起创建', expected: '投剧', case_ids: ['OLD-002'] },
    { id: 'R-3', module: '模块', expected: '条件二', case_ids: ['OLD-001'] },
    { id: 'R-4', module: '发起创建', expected: '单项目', case_ids: ['OLD-003'] },
  ];
  const result = buildCasesFromRuleCatalog(rules, { case_prefix: 'NEW', business_flow_modules: ['发起创建'],
    rule_scenarios: [{ id: 'module-check', title: '两个条件', rule_ids: ['R-1', 'R-3'] },
      { id: 'main-flow', title: '创建', rule_ids: ['R-2', 'R-4'] }],
    flow_result_checks: ['核对最终状态'] });
  assert.deepEqual(result.cases.map(c => c.case_id), ['NEW-MODULE-CHECK', 'NEW-MAIN-FLOW']);
  assert.deepEqual(result.cases.map(c => c.module), ['模块', '发起创建']);
  assert.deepEqual(result.rules.map(r => r.case_ids), [['NEW-MODULE-CHECK'], ['NEW-MAIN-FLOW'], ['NEW-MODULE-CHECK'], ['NEW-MAIN-FLOW']]);
  assert.deepEqual(result.cases[1].metadata.required_assets, ['核对最终状态']);
  assert.equal(JSON.stringify(result).includes('OLD-'), false);
});

test('unmapped rules remain separate and invalid scenario maps fail clearly', () => {
  const rules = [{ id: 'R-1', module: '模块', expected: '条件一' }, { id: 'R-2', module: '模块', expected: '条件二' }];
  assert.equal(buildCasesFromRuleCatalog(rules).cases.length, 2);
  assert.throws(() => buildCasesFromRuleCatalog(rules, { rule_scenarios: [{ id: 'mixed', title: '重复', rule_ids: ['R-1', 'R-1'] }] }), /DUPLICATE_SCENARIO_RULE/);
  assert.throws(() => buildCasesFromRuleCatalog(rules, { rule_scenarios: [{ id: 'missing', title: '未知', rule_ids: ['R-3'] }] }), /UNKNOWN_SCENARIO_RULE/);
});
