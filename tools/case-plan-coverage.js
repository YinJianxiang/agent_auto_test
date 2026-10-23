'use strict';

// A rule catalog is an authored inventory of requirement facts, not a claim inferred
// from case titles. Every catalog entry must name the cases that verify it or explain
// why its oracle is blocked.
function auditCasePlan(source, cases) {
  const scenarioMatrix = require('./scenario-matrix').auditScenarioMatrix(source.metadata?.scenario_matrix, cases);
  const rules = source.requirement_rules;
  if (rules === undefined) return { status: scenarioMatrix.status === 'gaps-found' ? 'gaps-found' : 'not-evaluated', reason: 'requirement_rules not supplied', scenario_matrix: scenarioMatrix };
  if (!Array.isArray(rules)) throw new Error('REQUIREMENT_RULES_MUST_BE_ARRAY');
  const ids = new Set();
  const caseById = new Map(cases.map(item => [item.case_id, item]));
  const rows = rules.map((rule, index) => {
    if (!rule || typeof rule.id !== 'string' || !rule.id.trim() || ids.has(rule.id)) {
      throw new Error(`INVALID_REQUIREMENT_RULE_ID: ${index}`);
    }
    ids.add(rule.id);
    if (!rule.module || !rule.expected || !rule.evidence_refs?.length) {
      throw new Error(`INCOMPLETE_REQUIREMENT_RULE: ${rule.id}`);
    }
    const caseIds = rule.case_ids || [];
    if (!Array.isArray(caseIds)) throw new Error(`INVALID_RULE_CASE_IDS: ${rule.id}`);
    const missing = caseIds.filter(id => !caseById.has(id));
    const moduleCases = caseIds.filter(id => caseById.get(id)?.metadata?.case_layer === 'module');
    const flowCases = caseIds.filter(id => caseById.get(id)?.metadata?.case_layer === 'flow');
    const flowRule = rule.layer === 'flow' || source.metadata?.business_flow_modules?.includes(rule.module);
    const state = missing.length ? 'invalid-reference'
      : rule.blocked_reason ? 'blocked'
        : flowRule && flowCases.length ? 'flow-planned'
        : !flowRule && moduleCases.length ? 'module-planned'
          : 'uncovered';
    return { id: rule.id, module: rule.module, expected: rule.expected,
      evidence_refs: rule.evidence_refs, case_ids: caseIds, module_case_ids: moduleCases,
      flow_case_ids: flowCases, missing_case_ids: missing,
      ...(rule.blocked_reason ? { blocked_reason: rule.blocked_reason } : {}), status: state };
  });
  const counts = Object.fromEntries(['module-planned', 'flow-planned', 'blocked', 'uncovered', 'invalid-reference']
    .map(status => [status, rows.filter(row => row.status === status).length]));
  return { status: counts.uncovered || counts['invalid-reference'] || scenarioMatrix.status === 'gaps-found' ? 'gaps-found'
    : source.metadata?.rule_inventory_complete === true ? 'mapped' : 'mapped-partial-inventory',
    total: rows.length, counts, rules: rows, scenario_matrix: scenarioMatrix,
    note: 'Planned means a module case is mapped; it does not prove execution or semantic correctness.' };
}

module.exports = { auditCasePlan };
