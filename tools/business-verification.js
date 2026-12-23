'use strict';

const { hashDefinition } = require('./common');
const { contractIssues } = require('./requirement-contract');
const { ASSERTION_ACTIONS, SUPPORTED_ACTIONS } = require('./action-contract');

const kinds = new Set(['presentation', 'positive', 'boundary', 'empty', 'calculation', 'export']);
const assertion = action => action && SUPPORTED_ACTIONS.has(action.action)
  && (ASSERTION_ACTIONS.has(action.action) || /^(expect-|assert-)/.test(action.action)
    || ['api-request', 'db-query'].includes(action.action) && action.expect?.records !== undefined);
const expectedRecords = action => ['api-request', 'db-query'].includes(action?.action) ? action.expect?.records?.rows : action?.records;
const recordKeys = action => ['api-request', 'db-query'].includes(action?.action) ? action.expect?.records?.keyColumns : action?.keyColumns;
const nonempty = action => ['expect-table-records', 'expect-file-records', 'api-request', 'db-query'].includes(action?.action) && expectedRecords(action)?.length > 0;
const zero = action => ['expect-count', 'expect-table-row-count', 'expect-file-row-count'].includes(action?.action)
  && (action.value === 0 || action.rowCount === 0 || action.maxRows === 0)
  || ['api-request', 'db-query'].includes(action?.action) && action.expect?.records?.rows?.length === 0;
const expectations = action => ['api-request', 'db-query'].includes(action.action) ? action.expect : {
  records: action.records, value: action.value, text: action.text, includes: action.includes,
  columns: action.columns, rowCount: action.rowCount, minRows: action.minRows, maxRows: action.maxRows };
const nonblank = value => typeof value === 'string' && value.trim().length > 0;

function caseRevision(testCase) {
  return hashDefinition({ case_id: testCase.case_id, expected: testCase.expected, actions: testCase.actions,
    ...(testCase.test_design ? {test_design:testCase.test_design,step_bindings:testCase.metadata?.step_bindings} : {}),
    ...(testCase.metadata?.page_ready ? { page_ready: testCase.metadata.page_ready, navigation_proof: testCase.metadata.navigation_proof } : {}),
    contract: testCase.metadata?.requirement_contract, verification: testCase.metadata?.verification });
}

function bindingIssues(testCase, binding, contract) {
  const issues = [];
  const rule = contract.rules.find(rule => rule.id === binding.rule_id);
  const actions = testCase.actions || [];
  if (!rule || rule.status !== 'confirmed') issues.push('CONFIRMED_RULE_REQUIRED');
  if (!kinds.has(binding.kind)) issues.push('VERIFICATION_KIND_REQUIRED');
  if (!binding.review?.reviewer || !binding.review.reason) issues.push('ASSERTION_SEMANTIC_REVIEW_REQUIRED');
  const indexes = binding.assertion_indices;
  if (!Array.isArray(indexes) || !indexes.length || new Set(indexes).size !== indexes.length
    || indexes.some(index => !Number.isInteger(index) || !assertion(actions[index]))) issues.push('BUSINESS_ASSERTION_INDICES_REQUIRED');
  const checked = (Array.isArray(indexes) ? indexes : []).map(index => actions[index]).filter(Boolean);
  if (testCase.metadata?.flow_binding?.status === 'expanded'
    && (indexes || []).some(index => index < testCase.metadata.flow_binding.action_count)) issues.push('INDEPENDENT_FLOW_RESULT_ASSERTION_REQUIRED');
  // A copied API/UI/DB response is useful for consistency, but is not an
  // independent expected value. Fixture IDs use the separate FIXTURE namespace.
  if (checked.some(action => /\$\{(?:RESULT|ENV):/.test(JSON.stringify(expectations(action))))) issues.push('INDEPENDENT_EXPECTED_VALUE_REQUIRED');
  const oracle = binding.oracle;
  if (!oracle || !['requirement', 'fixture', 'formula'].includes(oracle.kind)
    || !nonblank(oracle.description) || !Array.isArray(oracle.rule_ids) || !oracle.rule_ids.includes(binding.rule_id)
    || oracle.rule_ids.some(id => !contract.rules.some(rule => rule.id === id && rule.status === 'confirmed'))) issues.push('INDEPENDENT_ORACLE_REQUIRED');
  if (['positive', 'boundary', 'calculation', 'export'].includes(binding.kind)) {
    if (!checked.some(nonempty)) issues.push('KNOWN_NONEMPTY_RECORDS_REQUIRED');
  }
  if (binding.kind === 'boundary') {
    // Included and excluded keys are distinct, reviewed samples. Exact full
    // records check the included side; scoped zero-count checks the excluded side.
    if (!Array.isArray(binding.included_keys) || !binding.included_keys.length
      || !Array.isArray(binding.excluded_keys) || !binding.excluded_keys.length
      || binding.included_keys.some(key => binding.excluded_keys.includes(key))) issues.push('DISTINCT_BOUNDARY_SAMPLES_REQUIRED');
    if (!checked.some(zero)) issues.push('BOUNDARY_EXCLUSION_ASSERTION_REQUIRED');
    const sampleIndexes = binding.sample_indices || [];
    if (!Array.isArray(sampleIndexes) || !sampleIndexes.length || sampleIndexes.some(index => !Number.isInteger(index)
      || !nonempty(actions[index]) || index >= Math.min(...(indexes || [])))) issues.push('BOUNDARY_SAMPLE_EXISTENCE_REQUIRED');
    const samples = sampleIndexes.flatMap(index => (expectedRecords(actions[index]) || []).map(record =>
      (recordKeys(actions[index]) || []).map(column => String(record[column])).join('|')));
    if ([...(binding.included_keys || []), ...(binding.excluded_keys || [])].some(key => !samples.includes(key))) issues.push('BOUNDARY_SAMPLE_KEYS_NOT_VERIFIED');
  }
  if (binding.kind === 'empty' && !checked.some(action => zero(action) || action.action === 'expect-empty-state' || action.action === 'assert-empty')) issues.push('EMPTY_RESULT_ASSERTION_REQUIRED');
  if (binding.kind === 'calculation' && (oracle?.kind !== 'formula' || !nonblank(oracle.formula)
    || !oracle.field_mapping || !Object.keys(oracle.field_mapping).length || !nonblank(oracle.precision) || !nonblank(oracle.null_policy))) issues.push('CALCULATION_CONTRACT_REQUIRED');
  if (binding.kind === 'calculation' && !checked.some(action => nonempty(action)
    && Object.keys(expectedRecords(action)[0]).some(column => !recordKeys(action)?.includes(column)))) issues.push('CALCULATION_VALUE_ASSERTION_REQUIRED');
  if (binding.kind === 'export') {
    for (const action of checked.filter(action => action.action.startsWith('expect-file-'))) {
      const ref = action.fileFrom || action.saveAs;
      const index = actions.indexOf(action);
      const producer = actions.slice(0, index).filter(candidate => candidate.saveAs === ref).at(-1);
      if (!ref || !producer || !['download', 'capture-download'].includes(producer.action)) issues.push('CURRENT_DOWNLOAD_REQUIRED');
    }
    if (!checked.some(action => action.action === 'expect-file-records')) issues.push('EXPORT_RECORD_VALUES_REQUIRED');
  }
  return [...new Set(issues)];
}

function verificationIssues(testCase) {
  const contract = testCase.metadata?.requirement_contract;
  const verification = testCase.metadata?.verification;
  if (!contract && !verification) return []; // Legacy runs remain explicitly unassessed.
  if (!verification || !['business', 'smoke', 'observation'].includes(verification.level)) return ['VERIFICATION_LEVEL_REQUIRED'];
  if (verification.level !== 'business') return [];
  const issues = contractIssues(contract);
  if (!contract?.rules) return issues;
  const ruleIds = testCase.metadata?.rule_ids || [];
  if (!ruleIds.length || new Set(ruleIds).size !== ruleIds.length || ruleIds.some(id => !contract.rules.some(rule => rule.id === id))) issues.push('CASE_RULE_IDS_REQUIRED');
  const bindings = verification.bindings || [];
  if (!Array.isArray(bindings) || !bindings.length) return [...issues, 'BUSINESS_BINDINGS_REQUIRED'];
  if (new Set(bindings.map(binding => binding.rule_id)).size !== bindings.length) issues.push('DUPLICATE_RULE_BINDING');
  for (const binding of bindings) {
    if (!ruleIds.includes(binding.rule_id)) issues.push(`UNDECLARED_CASE_RULE: ${binding.rule_id}`);
    issues.push(...bindingIssues(testCase, binding, contract).map(issue => `${binding.rule_id}: ${issue}`));
  }
  const missing = ruleIds.filter(id => !bindings.some(binding => binding.rule_id === id));
  if (missing.length && !(verification.allow_partial === true && verification.limitations?.length)) issues.push(`UNBOUND_CASE_RULES: ${missing.join(',')}`);
  return [...new Set(issues)];
}

function assessCase(testCase, attempt, options = {}) {
  const verification = testCase.metadata?.verification;
  const contract = testCase.metadata?.requirement_contract;
  const base = { status: 'not-evaluated', rules: [], reason: '未配置独立业务验证契约；执行通过不代表业务验收通过' };
  if (!verification || verification.level !== 'business') return { ...base, level: verification?.level || 'legacy' };
  if (!attempt?.completed_at) return { status: 'not-run', rules: [], reason: '本次尚无已结束的执行证据' };
  const issues = verificationIssues(testCase);
  if (options.sourceVerified !== true) issues.push('EXECUTION_SOURCE_NOT_VERIFIED');
  if (attempt.evidence_mode !== 'live') issues.push('LIVE_EVIDENCE_REQUIRED');
  if (attempt.actual?.case_revision !== caseRevision(testCase)) issues.push('EXECUTION_CASE_REVISION_MISMATCH');
  if (attempt.actual?.business_resources && !['cleaned', 'preserved'].includes(attempt.actual.business_resources.status)) issues.push('BUSINESS_RESOURCE_CLEANUP_UNRESOLVED');
  if (!options.run || options.run.status !== 'completed' || options.run.cursor?.reconcile_required
    || options.run.data_fixtures && options.run.data_fixtures.status !== 'cleaned') issues.push('RUN_NOT_FINAL_OR_CLEAN');
  const deferred = testCase.metadata.first_generation_review?.deferred_checks;
  const incomplete = Array.isArray(deferred) && deferred.some(x=>x?.origin==='requirement');
  const rules = (testCase.metadata.rule_ids || []).map(id => {
    const binding = verification.bindings?.find(binding => binding.rule_id === id);
    const recorded = attempt.actual?.action_results || [];
    const valid = binding && contract?.rules && !bindingIssues(testCase, binding, contract).length
      && [...binding.assertion_indices, ...(binding.sample_indices || [])].every(index => recorded.some(result => result.index === index && result.execution_status === 'passed'
        && result.action === testCase.actions[index]?.action && result.action_revision === hashDefinition(testCase.actions[index])));
    return { id, assertion_indices: binding?.assertion_indices || [], status: !incomplete && !issues.length && valid && attempt.outcome === 'PASS' ? 'verified' : 'unverified' };
  });
  const all = rules.length > 0 && rules.every(rule => rule.status === 'verified');
  const failedIndex = attempt.actual?.failed_step;
  const failedRuleAssertion = !issues.length && attempt.outcome === 'FAIL' && !['navigation', 'page-ready', 'cleanup'].includes(attempt.actual?.failure_phase)
    && Number.isInteger(failedIndex) && (verification.bindings || []).some(b => b.assertion_indices?.includes(failedIndex));
  return { status: failedRuleAssertion ? 'failed' : attempt.outcome !== 'PASS' ? 'unverified'
    : all && !verification.limitations?.length ? 'passed' : 'partial', rules, issues,
    reason: ['resources','navigation', 'page-ready'].includes(attempt.actual?.failure_phase) ? '资源、导航或页面就绪前置失败，业务规则未验证'
      : issues.join('; ') || (incomplete ? '仍有需求检查点未执行' : '') || (all && !verification.limitations?.length ? '本次绑定规则的独立断言均有有效执行证据' : verification.limitations?.join('; ') || '仍有规则缺少绑定或实际断言证据') };
}

function assessRun(source, cases, run, options = {}) {
  const contract = source.metadata?.requirement_contract;
  const sourceVerified = options.sourceVerified ?? (!!source.revision && source.revision === run.case_source_revision);
  const assessments = Object.fromEntries(cases.map(testCase => [testCase.case_id,
    assessCase(testCase, run.results?.[testCase.case_id]?.attempts?.at(-1), { ...options, sourceVerified, run })]));
  const counts = Object.fromEntries(['passed', 'partial', 'failed', 'unverified', 'not-run', 'not-evaluated']
    .map(status => [status, Object.values(assessments).filter(assessment => assessment.status === status).length]));
  if (!contract) return { status: 'not-evaluated', counts, cases: assessments, rule_coverage: null };
  const stale = contractIssues(contract);
  const planned = new Set(cases.flatMap(testCase => testCase.metadata?.rule_ids || []));
  const rules = contract.rules.map(rule => {
    const required = source.cases.filter(testCase => testCase.metadata?.rule_ids?.includes(rule.id)).map(testCase => testCase.case_id);
    const links = cases.filter(testCase => testCase.metadata?.rule_ids?.includes(rule.id)).map(testCase => ({
      case_id: testCase.case_id, run_id: run.run_id,
      attempt_id: run.results?.[testCase.case_id]?.attempts?.at(-1)?.attempt_id || null,
      ...assessments[testCase.case_id].rules.find(item => item.id === rule.id) }));
    return { id: rule.id, expected: rule.expected, evidence_refs: rule.evidence_refs, planned: planned.has(rule.id), required_case_ids: required, links,
      verified: !stale.length && required.length > 0 && required.every(id => links.some(link => link.case_id === id && link.status === 'verified'
        && (cases.find(testCase => testCase.case_id === link.case_id)?.metadata?.case_layer || 'module') === rule.layer)) };
  });
  const total = rules.length, design = rules.filter(rule => rule.planned).length, verified = rules.filter(rule => rule.verified).length;
  return { status: stale.length ? 'stale' : verified === total && contract.inventory_complete ? 'verified' : 'partial',
    counts, cases: assessments, rule_coverage: { denominator: 'declared-rule-inventory', inventory_complete: contract.inventory_complete,
      total, planned: design, verified, planned_ratio: design / total, verified_ratio: verified / total, stale, rules } };
}

module.exports = { verificationIssues, assessCase, assessRun, caseRevision };
