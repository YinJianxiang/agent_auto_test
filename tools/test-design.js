'use strict';
const fs = require('node:fs');
const { readDocument, writeDocument, sha256File, hashDefinition } = require('./common');
const detailed = v => typeof v === 'string' && v.trim() && !/^(正常|正确|成功|通过|待补|待确认|ok|success|normal|correct|works)$/i.test(v.trim());
const assertion = a => /^(expect-|assert-)/.test(a?.action || '') || ['api-request','db-query'].includes(a?.action) && a.expect;

function designIssues(c) {
  const d = c.test_design, issues = [];
  issues.push(...require('./first-generation-quality').qualityIssues(c));
  if (!d || ![1,2].includes(d.version) || !Array.isArray(d.steps) || !d.steps.length) return [...issues, 'STRUCTURED_TEST_DESIGN_REQUIRED'];
  if (d.steps.some(s=>!s || typeof s!=='object') || d.prerequisites?.some?.(p=>!p || typeof p!=='object')) return ['DESIGN_OBJECTS_REQUIRED'];
  if (!d.review?.reviewer || !d.review.reason) issues.push('TEST_DESIGN_REVIEW_REQUIRED');
  if (!Array.isArray(d.prerequisites) || new Set(d.prerequisites.map(p=>p.id)).size !== d.prerequisites.length) issues.push('DESIGN_PREREQUISITES_REQUIRED');
  for (const p of d.prerequisites || []) if (!p.id || !detailed(p.description) || p.status !== 'ready') issues.push(`DESIGN_PREREQUISITE_NOT_READY:${p.id}`);
  const ids = d.steps.map(s=>s.step_id), rules = c.metadata?.rule_ids || [];
  if (ids.some(id=>!id) || new Set(ids).size !== ids.length) issues.push('UNIQUE_DESIGN_STEP_IDS_REQUIRED');
  for (const s of d.steps) {
    if (![s.purpose,s.operation?.target,s.operation?.description,s.completion,s.expected,s.verification].every(detailed)
      || !Array.isArray(s.operation?.allowed_actions) || !s.operation.allowed_actions.length
      || !Object.hasOwn(s,'input') || !Array.isArray(s.evidence) || !s.evidence.length
      || !Array.isArray(s.requires) || s.requires.some(id=>!(d.prerequisites || []).some(p=>p.id===id))
      || s.on_precondition_failure !== 'stop') issues.push(`DESIGN_STEP_INCOMPLETE:${s.step_id}`);
    if (!Array.isArray(s.rule_ids) || s.rule_ids.some(id=>!rules.includes(id))) issues.push(`DESIGN_STEP_RULE_INVALID:${s.step_id}`);
  }
  if (rules.some(id=>!d.steps.some(s=>s.rule_ids?.includes(id)))) issues.push('DESIGN_RULE_COVERAGE_REQUIRED');
  if (d.version === 2) issues.push(...require('./design-methods').methodIssues(c), ...require('./design-resources').resourceIssues(d));
  return issues;
}

function bindingIssues(c, { verifyResources = true } = {}) {
  if (!c.test_design) return c.metadata?.test_design_required ? ['STRUCTURED_TEST_DESIGN_REQUIRED'] : [];
  const issues = designIssues(c), mappings = c.metadata?.step_bindings;
  if (verifyResources && c.test_design.version === 2 && !issues.length) {
    try { require('./design-resources').verifyResources(c); } catch (error) { issues.push(error.message); }
  }
  if (!Array.isArray(mappings) || mappings.length !== c.test_design.steps.length || new Set(mappings.map(m=>m.step_id)).size !== mappings.length) return [...issues,'DESIGN_STEP_BINDINGS_REQUIRED'];
  const owned = new Set(); let previous = -1;
  for (const step of c.test_design.steps) {
    const m = mappings.find(m=>m.step_id===step.step_id);
    if (!m?.review?.reviewer || !m.review.reason || m.target !== step.operation.target || !m.action_indices?.length || !Array.isArray(m.assertion_indices)) { issues.push(`STEP_BINDING_REVIEW_REQUIRED:${step.step_id}`); continue; }
    for (const index of m.action_indices) {
      if (!Number.isInteger(index) || !c.actions[index] || owned.has(index) || index <= previous) issues.push(`STEP_ACTION_MAPPING_INVALID:${step.step_id}`);
      else if (!step.operation.allowed_actions.includes(c.actions[index].action)) issues.push(`ACTION_OUTSIDE_STEP_DESIGN:${step.step_id}:${index}`);
      previous = index; owned.add(index);
    }
    if (!m.assertion_indices.length || m.assertion_indices.some(i=>!m.action_indices.includes(i) || !assertion(c.actions[i]))) issues.push(`STEP_ASSERTION_REQUIRED:${step.step_id}`);
    for (const id of step.rule_ids) {
      const b = c.metadata.verification?.bindings?.find(b=>b.rule_id===id);
      if (!b || !m.assertion_indices.some(i=>b.assertion_indices?.includes(i))) issues.push(`STEP_RULE_ASSERTION_UNMAPPED:${step.step_id}:${id}`);
    }
  }
  if (owned.size !== c.actions.length) issues.push('UNPLANNED_OR_UNMAPPED_ACTIONS');
  return [...new Set(issues)];
}

function readiness(c) {
  return { design: c.test_design ? (designIssues(c).length ? 'needs-detail' : 'ready') : 'legacy-unassessed',
    binding: c.actions?.length ? (bindingIssues(c).length ? 'needs-binding' : 'ready') : 'unbound', runtime: 'not-checked' };
}

function applyDesign(input, planFile, output) {
  output = require('./output-store').resolve(output);
  if (fs.existsSync(output)) throw Error('DESIGNED_OUTPUT_EXISTS');
  const source = readDocument(input), plan = readDocument(planFile);
  if (plan.case_source_revision !== 'sha256:'+sha256File(input)) throw Error('DESIGN_CASE_SOURCE_STALE');
  if (!plan.cases?.length || new Set(plan.cases.map(c=>c.case_id)).size !== plan.cases.length) throw Error('DESIGN_CASES_REQUIRED');
  const selected = new Map();
  for (const entry of plan.cases) {
    const c = source.cases.find(c=>c.case_id===entry.case_id);
    if (!c || c.actions?.length || c.metadata?.design_status !== 'reviewed') throw Error('UNBOUND_REVIEWED_CASE_REQUIRED');
    if (c.test_design?.version === 2 && entry.test_design?.version !== 2) throw Error('TEST_DESIGN_VERSION_DOWNGRADE');
    const candidate = { ...c, test_design: entry.test_design, metadata: { ...c.metadata, test_design_required: true } };
    const issues=designIssues(candidate); if (issues.length) throw Error('TEST_DESIGN_INVALID:'+issues.join(';'));
    candidate.metadata.design_revision=require('./requirement-understanding').caseDesignRevision(candidate);
    selected.set(c.case_id,candidate);
  }
  source.cases=source.cases.map(c=>selected.get(c.case_id)||c);
  if (source.metadata?.generation_review) {
    const audit=require('./generation-review').auditGenerationReview(source,source.cases,{baseDir:require('node:path').dirname(input)});
    source.metadata.generation_review_audit=audit;
    if (!audit.summary) delete source.metadata.generation_review.summary;
  }
  writeDocument(output,source);
  return {status:'DESIGN_READY_NOT_BOUND',output,designed:selected.size};
}

function stepResults(c, attempt) {
  if (!c.test_design || bindingIssues(c,{verifyResources:false}).length) return [];
  const recorded=attempt?.actual?.action_results || [],sourceMatches=attempt?.actual?.case_revision===require('./business-verification').caseRevision(c);
  return c.test_design.steps.map(step=>{
    const m=c.metadata.step_bindings.find(m=>m.step_id===step.step_id);
    const actual=recorded.filter(r=>m.action_indices.includes(r.index));
    const failed=attempt?.actual?.failed_step;
    const passed=sourceMatches && m.action_indices.every(i=>actual.some(r=>r.index===i&&r.execution_status==='passed'&&r.action_revision===hashDefinition(c.actions[i])));
    return {step_id:step.step_id,purpose:step.purpose,expected:step.expected,verification:step.verification,
      action_indices:m.action_indices,assertion_indices:m.assertion_indices,
      status:passed?'passed':sourceMatches&&['resources','navigation','page-ready'].includes(attempt?.actual?.failure_phase)?'blocked'
        :sourceMatches&&Number.isInteger(failed)&&m.action_indices.includes(failed)?'failed':'not-verified',
      actual_actions:actual.map(a=>({index:a.index,action:a.action,status:a.execution_status})),
      evidence:(attempt?.actual?.step_evidence||[]).filter(e=>m.action_indices.includes(e.index)).map(e=>e.file)};
  });
}
module.exports={designIssues,bindingIssues,readiness,applyDesign,stepResults};
