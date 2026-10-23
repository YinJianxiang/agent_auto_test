'use strict';

function buildCasesFromRuleCatalog(rules, options = {}) {
  if (!Array.isArray(rules) || !rules.length) throw new Error('REQUIREMENT_RULES_REQUIRED');
  const flows = new Set(options.business_flow_modules || []);
  const modules = [...new Set(rules.map(rule => rule.module))];
  const cases = [];
  const mapped = new Map();
  const byId = new Map(rules.map(rule => [rule.id, rule]));
  if (byId.size !== rules.length || rules.some(rule => !rule.id || !rule.module || !rule.expected)) throw new Error('INVALID_REQUIREMENT_RULES');
  const scenarios = options.rule_scenarios || [];
  if (!Array.isArray(scenarios)) throw new Error('INVALID_RULE_SCENARIOS');
  const matrix = options.scenario_matrix;
  if (matrix) require('./scenario-matrix').validateMatrix(matrix);
  const assigned = new Set();
  const scenarioIds = new Set();
  const groups = scenarios.map((scenario, index) => {
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(scenario?.id || '') || !scenario.title || !Array.isArray(scenario.rule_ids) || !scenario.rule_ids.length) throw new Error(`INVALID_RULE_SCENARIO: ${index}`);
    if (scenarioIds.has(scenario.id)) throw new Error(`DUPLICATE_RULE_SCENARIO: ${scenario.id}`);
    scenarioIds.add(scenario.id);
    if (scenario.matrix_row_id !== undefined && (!matrix || !matrix.rows.some(row => row.id === scenario.matrix_row_id && row.status === 'applicable' && row.layers.includes(scenario.layer)))) throw Error(`INVALID_SCENARIO_MATRIX_BINDING: ${scenario.id}`);
    if (scenario.layer !== undefined && !['module', 'flow'].includes(scenario.layer)) throw Error(`INVALID_SCENARIO_LAYER: ${scenario.id}`);
    const localIds = new Set();
    const selected = scenario.rule_ids.map(id => {
      if (!byId.has(id)) throw new Error(`UNKNOWN_SCENARIO_RULE: ${id}`);
      if (localIds.has(id) || (assigned.has(id) && !matrix)) throw new Error(`DUPLICATE_SCENARIO_RULE: ${id}`);
      localIds.add(id);
      assigned.add(id);
      return byId.get(id);
    });
    if (new Set(selected.map(rule => rule.module)).size !== 1) throw new Error(`CROSS_MODULE_SCENARIO: ${scenario.id}`);
    return { ...scenario, module: selected[0].module, rules: selected };
  });
  for (const rule of rules) if (!assigned.has(rule.id)) groups.push({ id: rule.id, title: rule.expected, module: rule.module, rules: [rule] });
  const ordered = [...groups.filter(group => !flows.has(group.module)), ...groups.filter(group => flows.has(group.module))];
  for (const module of [...modules.filter(name => !flows.has(name)), ...modules.filter(name => flows.has(name))]) {
    for (const scenario of ordered.filter(group => group.module === module)) {
      const group = scenario.rules;
      const layer = scenario.layer || (flows.has(module) ? 'flow' : 'module');
      const isFlow = layer === 'flow';
      const strict = options.understanding_version === 1;
      if (strict && group.length > 1 && group.some(rule => {
        const { scopeContains } = require('./requirement-understanding');
        return !scopeContains(rule.scope, group[0].scope) || !scopeContains(group[0].scope, rule.scope);
      })) throw Error(`CROSS_SCOPE_SCENARIO: ${scenario.id}`);
      const reviewed = !strict || group.every(rule => options.rule_readiness?.[rule.id] === 'confirmed');
      const caseId = `${options.case_prefix || 'RULE'}-${scenario.id.toUpperCase()}`;
      if (cases.some(item => item.case_id === caseId)) throw Error(`DUPLICATE_GENERATED_CASE_ID: ${caseId}`);
      group.forEach(rule => mapped.set(rule.id, [...(mapped.get(rule.id) || []), caseId]));
      cases.push({
        case_id: caseId,
        module,
        title: `${reviewed ? '' : '待确认测试方向：'}${module}：${scenario.title}`,
        preconditions: [...new Set([...(isFlow ? (options.flow_preconditions || []) : []), ...(scenario.preconditions || []),
          ...group.flatMap(rule => rule.preconditions || [])])],
        steps: scenario.steps || (isFlow ? (options.flow_steps || []) : group.map(rule => `核对 ${rule.id}：${rule.expected}`)),
        expected: group.map(rule => `${rule.id} ${rule.expected}`).join('；'),
        actions: [],
        metadata: {
          case_layer: layer,
          ...(scenario.matrix_row_id ? { matrix_row_id: scenario.matrix_row_id } : {}),
          ...(strict ? { requirement_scope: group[0].scope,
            rule_definition_revisions: Object.fromEntries(group.map(rule => [rule.id, require('./requirement-understanding').ruleRevision(rule)])),
            design_status: reviewed ? 'reviewed' : 'needs-confirmation', binding_status: reviewed ? 'unbound' : 'blocked',
            acceptance_category: group.some(rule => rule.origin === 'extension') ? 'extension' : 'requirement',
            verification: { level: reviewed ? 'business' : 'observation', bindings: [], limitations: reviewed ? [] : ['规则范围、预期或确认依据未完成审阅；不能绑定为正式验收。'] } } : {}),
          rule_ids: group.map(rule => rule.id),
          test_inputs: group.flatMap(rule => rule.inputs || []),
          scenario_id: scenario.id,
          evidence_refs: group.flatMap(rule => rule.evidence_refs || []),
          required_assets: [...group.filter(rule => rule.blocked_reason).map(rule => rule.blocked_reason), ...(isFlow ? (options.flow_result_checks || []) : [])],
          ...(isFlow ? { context_requirements: options.flow_context_requirements || [] } : {}),
          generated_from: 'requirement-rule-catalog',
          review_status: 'needs-binding',
        },
      });
    }
  }
  return {
    cases: cases.sort((a, b) => Number(a.metadata.case_layer === 'flow') - Number(b.metadata.case_layer === 'flow')),
    rules: rules.map(({ case_ids: _legacyCaseIds, ...rule }) => ({ ...rule, case_ids: mapped.get(rule.id) })),
  };
}

module.exports = { buildCasesFromRuleCatalog };
