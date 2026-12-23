'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { readDocument, writeDocument, sha256File, hashDefinition } = require('./common');
const { caseDesignRevision, scopeContains, inspectUnderstanding } = require('./requirement-understanding');
const { contractIssues } = require('./requirement-contract');
const { executableIssues } = require('./case-source');
const { actionValidationIssues } = require('./action-contract');

function normalizedScope(scope) {
  return Object.fromEntries(['systems', 'business_lines', 'pages', 'roles'].map(k => [k, [...(scope?.[k] || [])].sort()]));
}

function bindRequirementCases(inputFile, bindingFile, outputFile) {
  const store = require('./output-store');
  outputFile = store.resolve(outputFile);
  if (fs.existsSync(outputFile)) throw Error('BOUND_CASE_OUTPUT_EXISTS');
  const source = readDocument(inputFile), plan = readDocument(bindingFile);
  if (plan.case_source_revision !== 'sha256:' + sha256File(inputFile)) throw Error('BINDING_CASE_SOURCE_STALE');
  if (!Array.isArray(plan.cases) || !plan.cases.length || new Set(plan.cases.map(c => c.case_id)).size !== plan.cases.length) throw Error('BINDING_CASES_REQUIRED');
  const byId = new Map((source.cases || []).map(c => [c.case_id, c]));
  const checked = new Map();
  let catalogRules;
  for (const entry of plan.cases) {
    const c = byId.get(entry.case_id), meta = c?.metadata;
    if (!c || meta?.understanding_version !== 1) throw Error(`UNDERSTANDING_CASE_REQUIRED:${entry.case_id}`);
    if (meta.design_status !== 'reviewed' || meta.design_revision !== caseDesignRevision(c)) throw Error(`CASE_DESIGN_REVIEW_REQUIRED:${entry.case_id}`);
    if (!meta.understanding_catalog || !fs.existsSync(store.resolve(meta.understanding_catalog))) throw Error('UNDERSTANDING_CATALOG_MISSING');
    const stale = contractIssues(meta.requirement_contract);
    if (stale.length) throw Error('BINDING_RULE_SOURCE_STALE:' + stale.join(','));
    const catalog = readDocument(meta.understanding_catalog);
    catalogRules ??= catalog.rules;
    const { contract } = inspectUnderstanding(catalog, { catalogFile: store.resolve(meta.understanding_catalog) });
    const rules = (meta.rule_ids || []).map(id => contract?.rules.find(r => r.id === id));
    if (!rules.length || rules.some(r => !r || r.status !== 'confirmed' || r.definition_revision !== meta.rule_definition_revisions?.[r.id])) throw Error('CONFIRMED_CURRENT_RULES_REQUIRED');
    if (hashDefinition(normalizedScope(entry.scope)) !== hashDefinition(normalizedScope(meta.requirement_scope))
      || rules.some(r => !scopeContains(r.scope, entry.scope))) throw Error('BINDING_SCOPE_OUTSIDE_REVIEWED_CASE');
    if (!entry.review?.reviewer || !entry.review.reason) throw Error('BINDING_SCOPE_SEMANTIC_REVIEW_REQUIRED');
    if (!Array.isArray(entry.actions) || !entry.actions.length) throw Error('BINDING_ACTIONS_REQUIRED');
    if (entry.verification?.level !== 'business' || entry.verification.allow_partial === true) throw Error('COMPLETE_BUSINESS_VERIFICATION_REQUIRED');
    const sampleDate = require('./check-planner').bindSampleDate(c,entry,plan.inventory);
    const navigation = entry.navigation && require('./navigation-binding').bindNavigation(entry.navigation, entry.actions);
    const realUi = entry.actions.some(a => ['goto-system', 'click', 'fill', 'check', 'select-option', 'press', 'upload', 'download'].includes(a.action) || a.action === 'goto' && /^(https?:|\/)/.test(a.url));
    if (realUi && !navigation) throw Error('VERIFIED_NAVIGATION_REQUIRED');
    const verification = structuredClone(entry.verification);
    const offset=navigation?.offset || 0;
    const stepBindings=entry.step_bindings?.map(m=>({...m,
      action_indices:[...(m.navigation_indices || []),...(m.action_indices || []).map(i=>i+offset)],
      assertion_indices:[...(m.navigation_assertion_indices || []),...(m.assertion_indices || []).map(i=>i+offset)]}));
    if (navigation) for (const binding of verification.bindings || []) for (const field of ['assertion_indices', 'sample_indices']) {
      if (binding[field]) binding[field] = binding[field].map(index => index + navigation.offset);
    }
    const candidate = { ...c, actions: navigation?.actions || entry.actions, metadata: { ...meta, binding_status: 'bound',
      ...(sampleDate ? {sample_date_binding:sampleDate} : {}),
      binding_scope: entry.scope, binding_review: entry.review, verification,
      ...(stepBindings ? {step_bindings:stepBindings} : {}),
      ...(navigation ? { page_ready: navigation.page_ready, navigation_proof: navigation.navigation_proof } : {}),
      ...(entry.context_requirements ? { context_requirements: entry.context_requirements } : {}) } };
    const issues = [...executableIssues(candidate), ...actionValidationIssues(candidate.actions)];
    if (issues.length) throw Error('BINDING_VALIDATION_FAILED:' + issues.join(';'));
    checked.set(c.case_id, candidate);
  }
  require('./generation-review').requireReviewedCases(source, inputFile, [...checked.keys()], catalogRules);
  const output = { ...source, cases: source.cases.map(c => checked.get(c.case_id) || c), metadata: { ...source.metadata,
    binding_review: { source_revision: plan.case_source_revision, plan_revision: 'sha256:' + sha256File(bindingFile), bound_case_ids: [...checked.keys()] } } };
  writeDocument(outputFile, output);
  return { output: outputFile, bound: checked.size, status: 'BOUND_NOT_EXECUTED' };
}

module.exports = { bindRequirementCases };
