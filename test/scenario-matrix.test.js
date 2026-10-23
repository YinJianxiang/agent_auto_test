'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { auditScenarioMatrix, validateMatrix } = require('../tools/scenario-matrix');
const { buildCasesFromRuleCatalog } = require('../tools/rule-catalog-case-builder');
const { auditCasePlan } = require('../tools/case-plan-coverage');
const matrix = () => ({ version: 1, inventory_complete: true, dimensions: { mode: ['first', 'second'] }, rows: [
  { id: 'first', values: { mode: 'first' }, status: 'applicable', reason: 'Reviewed scope', layers: ['module', 'flow'] },
  { id: 'second', values: { mode: 'second' }, status: 'excluded', reason: 'Explicitly outside scope', layers: ['module', 'flow'] },
] });
const rules = [{ id: 'R', module: 'Config', expected: 'Reviewed expected value', evidence_refs: [{ file: 'req.md', line: 1 }] }];
const scenarios = [
  { id: 'page', title: 'Page verification', rule_ids: ['R'], matrix_row_id: 'first', layer: 'module' },
  { id: 'journey', title: 'Flow verification', rule_ids: ['R'], matrix_row_id: 'first', layer: 'flow', steps: ['Submit and verify result'] },
];

test('same rule supports separate page and flow drafts with explicit project mapping', () => {
  const result = buildCasesFromRuleCatalog(rules, { scenario_matrix: matrix(), rule_scenarios: scenarios });
  assert.deepEqual(result.rules[0].case_ids, ['RULE-PAGE', 'RULE-JOURNEY']);
  assert.deepEqual(result.cases.map(item => item.metadata.case_layer), ['module', 'flow']);
  assert.deepEqual(result.cases[1].steps, ['Submit and verify result']);
  assert.ok(result.cases.every(item => item.actions.length === 0));
  assert.equal(auditScenarioMatrix(matrix(), result.cases).status, 'mapped');
  const partial = auditScenarioMatrix(matrix(), result.cases.slice(0, 1));
  assert.equal(partial.status, 'gaps-found');
  assert.equal(partial.gaps[0].layer, 'flow');
  assert.equal(auditCasePlan({ requirement_rules: result.rules, metadata: { scenario_matrix: matrix() } }, result.cases.slice(0, 1)).status, 'gaps-found');
});

test('pending rules cannot count as planned combinations', () => {
  const result = buildCasesFromRuleCatalog(rules, { scenario_matrix: matrix(), rule_scenarios: scenarios, understanding_version: 1, rule_readiness: {} });
  assert.equal(auditScenarioMatrix(matrix(), result.cases).gaps[0].status, 'blocked');
  assert.ok(result.cases.every(item => item.actions.length === 0 && item.title.startsWith('待确认')));
});

test('omitted, excluded and unknown combinations cannot silently pass', () => {
  const m = matrix(); m.rows.pop();
  assert.deepEqual(auditScenarioMatrix(m, []).omitted_combinations, [{ mode: 'second' }]);
  assert.throws(() => buildCasesFromRuleCatalog(rules, { scenario_matrix: matrix(), rule_scenarios: [{ ...scenarios[0], matrix_row_id: 'second' }] }), /INVALID_SCENARIO_MATRIX_BINDING/);
  assert.deepEqual(auditScenarioMatrix(matrix(), [{ case_id: 'BAD', metadata: { matrix_row_id: 'unknown', case_layer: 'flow' } }]).invalid_case_ids, ['BAD']);
  const pending = matrix(); pending.rows[1].status = 'pending';
  assert.equal(auditScenarioMatrix(pending, []).status, 'gaps-found');
});

test('invalid dimensions, decisions and duplicate combinations are rejected', () => {
  const m = matrix(); m.rows.push({ ...m.rows[0], id: 'duplicate' });
  assert.throws(() => validateMatrix(m), /DUPLICATE_MATRIX_COMBINATION/);
  const missing = matrix(); missing.rows[0].reason = '';
  assert.throws(() => validateMatrix(missing), /MATRIX_DECISION_REQUIRED/);
  const bad = matrix(); bad.rows[0].values.mode = 'not-declared';
  assert.throws(() => validateMatrix(bad), /INVALID_MATRIX_VALUES/);
  assert.equal(auditScenarioMatrix(null, []).status, 'not-evaluated');
});

test('human case table exposes missing flow and excluded combinations instead of only a total count', () => {
  const result = buildCasesFromRuleCatalog(rules, { scenario_matrix: matrix(), rule_scenarios: scenarios });
  const table = require('../tools/case-table').renderTable({ metadata: { scenario_matrix: matrix() }, cases: result.cases.slice(0, 1) }, 'fixture.json', 'fixture-revision');
  assert.match(table, /场景矩阵：gaps-found/);
  assert.match(table, /flow.*uncovered/);
  assert.match(table, /second.*excluded/);
  assert.match(table, /不代表执行通过/);
});
