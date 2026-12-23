'use strict';
const { hashDefinition } = require('./common');
const text = value => typeof value === 'string' && value.trim().length > 0;
const list = value => Array.isArray(value) ? value : [];

// Review meaning is supplied by the agent; this validates its scope and freshness.
function definition(c) {
  return hashDefinition({ case_id: c.case_id, title: c.title, steps: c.steps, expected: c.expected,
    preconditions: c.preconditions || [], rule_ids: c.metadata?.rule_ids || [], scope: c.metadata?.requirement_scope || null });
}

function qualityIssues(c) {
  const q = c.metadata?.first_generation_review;
  if (!q && !c.metadata?.first_generation_review_required) return [];
  if (!q) return ['FIRST_GENERATION_REVIEW_REQUIRED'];
  const issues = [], add = code => issues.push(code);
  if (![1, 2].includes(q.version) || !text(q.reviewer) || !text(q.objective) || !text(q.cohesion_reason)) add('FIRST_GENERATION_SCOPE_REVIEW_REQUIRED');
  if (c.metadata?.first_generation_review_version === 2 && q.version !== 2) add('FIRST_GENERATION_V2_REQUIRED');
  if (q.version === 2 && (!q.scenario || ['business_line', 'content_type', 'entry', 'object'].some(k => !text(q.scenario[k])))) add('FIRST_GENERATION_SCENARIO_REQUIRED');
  if (q.version === 2) {
    const knowledge = list(q.knowledge_application);
    for (const kind of ['business', 'method']) {
      if (!knowledge.some(k => k?.kind === kind)) add('FIRST_GENERATION_KNOWLEDGE_REVIEW_REQUIRED:' + kind);
    }
    for (const k of knowledge) {
      if (!k || !['business', 'method'].includes(k.kind) || !text(k.file) || !/^[a-f0-9]{64}$/i.test(k.sha256 || '')
        || !text(k.locator) || !Number.isInteger(k.line) || k.line < 1 || !text(k.quote)
        || !text(k.reason) || !['adopt', 'reference', 'not-applicable'].includes(k.decision)) {
        add('FIRST_GENERATION_KNOWLEDGE_SOURCE_INVALID'); continue;
      }
      if (k.decision !== 'not-applicable' && (!text(k.application) || !list(k.step_indices).length
        || k.step_indices.some(i => !Number.isInteger(i) || i < 0 || i >= list(c.steps).length))) add('FIRST_GENERATION_KNOWLEDGE_APPLICATION_REQUIRED:' + k.kind);
      if (k.decision === 'not-applicable' && list(k.step_indices).length) add('FIRST_GENERATION_KNOWLEDGE_EXCLUSION_INVALID:' + k.kind);
    }
  }
  if (q.case_revision !== definition(c)) add('FIRST_GENERATION_REVIEW_STALE');
  const resources = list(q.resources), checks = list(q.checks), ids = new Set(), covered = new Set();
  if (!Array.isArray(q.resources) || resources.some(r => !r || !text(r.id) || !text(r.preparation) || !text(r.recovery)
    || !['ready', 'pending'].includes(r.status)) || new Set(resources.map(r => r?.id)).size !== resources.length) add('FIRST_GENERATION_RESOURCE_PLAN_REQUIRED');
  if (!checks.length) add('FIRST_GENERATION_CHECKS_REQUIRED');
  for (const check of checks) {
    if (!check || !text(check.id) || ids.has(check.id)) { add('FIRST_GENERATION_CHECK_ID_INVALID'); continue; }
    if (!text(check.expected) || !text(check.basis) || !['requirement', 'supplementary'].includes(check.origin)
      || !Array.isArray(check.step_indices) || !check.step_indices.length
      || check.step_indices.some(i => !Number.isInteger(i) || i < 0 || i >= list(c.steps).length)) add('FIRST_GENERATION_EXPECTATION_REQUIRED:' + check.id);
    if (q.version === 2) {
      const sources = list(check.sources), route = check.operation_path;
      if (!sources.length || sources.some(s => !s || !text(s.ref) || !text(s.locator) || !text(s.quote))) add('FIRST_GENERATION_SOURCE_REQUIRED:' + check.id);
      if (!route || !['prototype', 'page', 'document'].includes(route.kind) || !text(route.evidence)
        || !text(route.action) || !text(route.observable_result)) add('FIRST_GENERATION_OPERATION_PATH_REQUIRED:' + check.id);
      if (check.origin === 'supplementary' && (check.gates_acceptance !== false || !text(check.selection_reason))) add('FIRST_GENERATION_SUPPLEMENTARY_SCOPE_INVALID:' + check.id);
      if (check.origin === 'requirement' && check.gates_acceptance !== true) add('FIRST_GENERATION_ACCEPTANCE_ROLE_REQUIRED:' + check.id);
      if (check.origin === 'requirement' && list(check.depends_on).some(id => checks.find(x => x?.id === id)?.origin === 'supplementary')) add('FIRST_GENERATION_SUPPLEMENTARY_DEPENDENCY:' + check.id);
    }
    for (const i of list(check.step_indices)) covered.add(i);
    if (!Array.isArray(check.requires) || check.requires.some(id => !resources.some(r => r?.id === id))) add('FIRST_GENERATION_RESOURCE_REFERENCE_INVALID:' + check.id);
    if (!Array.isArray(check.depends_on) || check.depends_on.some(id => !ids.has(id))
      || (check.depends_on.length && !text(check.dependency_reason))) add('FIRST_GENERATION_DEPENDENCY_INVALID:' + check.id);
    ids.add(check.id);
  }
  if (list(c.steps).some((_, i) => !covered.has(i))) add('FIRST_GENERATION_UNREVIEWED_STEPS');
  const deferred = list(q.deferred_checks);
  if (q.deferred_checks !== undefined && (!Array.isArray(q.deferred_checks) ||
      deferred.some(x=>!text(x?.id) || ids.has(x.id) || !text(x.expected) || !text(x.reason)
        || !['requirement','supplementary'].includes(x.origin)) ||
      new Set(deferred.map(x=>x?.id)).size!==deferred.length ||
      checks.some(x=>list(x?.depends_on).some(id=>deferred.some(d=>d?.id===id))))) {
    add('DEFERRED_CHECK_INVALID');
  }
  // A missing, unrelated sample must not be made a prerequisite for an entire case.
  for (const resource of resources.filter(r => r?.status === 'pending')) {
    const dependent = checks.filter(check => list(check?.requires).includes(resource.id));
    if (dependent.length && dependent.length !== checks.length) add('FIRST_GENERATION_PARTIAL_RESOURCE_BLOCK:' + resource.id);
  }
  return [...new Set(issues)];
}

function audit(cases) {
  const entries = cases.filter(c => c.metadata?.design_status !== 'needs-confirmation').map(c => ({ case_id: c.case_id,
    reviewed: Boolean(c.metadata?.first_generation_review), issues: qualityIssues(c) }));
  return { status: entries.some(c => c.issues.length) ? 'gaps-found'
    : !entries.some(c => c.reviewed) ? 'not-recorded'
      : entries.every(c => c.reviewed) ? 'references-checked' : 'partially-reviewed', cases: entries,
    note: '仅核对逐例复核结构、来源定位、操作路径记录、验收角色与版本；来源真实性、目标是否单一、预期是否准确仍需Agent对照原文和页面审阅。不会自动拆用例或宣称资源实际可用。' };
}

module.exports = { definition, qualityIssues, audit };
