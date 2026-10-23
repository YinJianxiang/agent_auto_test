'use strict';
const fs = require('node:fs');
const { readDocument, sha256File, resolveProjectPath } = require('./common');

const profiles = { 'batch-creation': ['configuration', 'submission', 'batch-result', 'media-verification'] };
const profileSources = { 'batch-creation': 'docs/business-knowledge/batch-creation-testing.md' };
const nonempty = v => typeof v === 'string' && v.trim().length > 0;
function sourceValid(ref) {
  return ref && nonempty(ref.file) && fs.existsSync(resolveProjectPath(ref.file))
    && sha256File(resolveProjectPath(ref.file)) === ref.sha256;
}
function validateScope(scope) {
  if (scope?.version !== 1 || !['batch-creation', 'custom'].includes(scope.profile)
    || !nonempty(scope.review?.reviewer) || !nonempty(scope.review?.reason)
    || !scope.sources?.length || !scope.sources.every(sourceValid)) throw Error('BUSINESS_SCOPE_REVIEW_REQUIRED');
  if (profileSources[scope.profile] && !scope.sources.some(ref => resolveProjectPath(ref.file) === resolveProjectPath(profileSources[scope.profile]))) {
    throw Error('BUSINESS_PROFILE_KNOWLEDGE_SOURCE_REQUIRED');
  }
  const ids = scope.stages?.map(s => s.id);
  if (!ids?.length || ids.some(id => !nonempty(id)) || new Set(ids).size !== ids.length
    || profiles[scope.profile]?.some(id => !ids.includes(id))) throw Error('BUSINESS_STAGES_REQUIRED');
  for (const s of scope.stages) {
    if (!['required', 'excluded'].includes(s.disposition)) throw Error('BUSINESS_STAGE_DISPOSITION_REQUIRED');
    if (s.disposition === 'excluded') validateExclusion(scope, 'stage', s.id, s.exclusion);
  }
  for (const e of scope.rule_exclusions || []) validateExclusion(scope, 'rule', e.id, e.exclusion);
  return scope;
}
function validateExclusion(scope, kind, id, ref) {
  if (!sourceValid(ref)) throw Error('EXCLUSION_SOURCE_REQUIRED');
  const guidance = readDocument(resolveProjectPath(ref.file));
  if (guidance.speaker !== 'user' || !nonempty(guidance.message_id) || !nonempty(guidance.text)
    || !nonempty(ref.quote) || !guidance.text.includes(ref.quote)
    || !guidance.exclusions?.some(e => e.profile === scope.profile && e.kind === kind && e.id === id)) {
    throw Error('EXCLUSION_EXACT_SCOPE_REQUIRED');
  }
}
function validateRuleExclusions(scope, catalog) {
  validateScope(scope);
  for (const q of catalog.open_questions || []) if (q.status === 'excluded') {
    if (!q.rule_ids?.length || q.rule_ids.some(id => !scope.rule_exclusions?.some(e => e.id === id))) {
      throw Error('RULE_EXCLUSION_OUTSIDE_USER_SCOPE');
    }
  }
}
function auditCoverage(scope, source, selectedIds) {
  validateScope(scope);
  const cases = source.cases || [], issues = [], mappings = [];
  for (const c of cases) for (const m of c.metadata?.business_coverage || []) {
    const stage = scope.stages.find(s => s.id === m.stage_id);
    if (!stage || stage.disposition === 'excluded') issues.push(`COVERAGE_STAGE_INVALID:${c.case_id}:${m.stage_id}`);
    if (!['planned', 'blocked'].includes(m.status) || !nonempty(m.application)
      || !m.step_ids?.length || m.step_ids.some(id => !c.test_design?.steps?.some(s => s.step_id === id && nonempty(s.expected)))) {
      issues.push(`COVERAGE_STEP_MAPPING_REQUIRED:${c.case_id}:${m.stage_id}`);
    }
    if (m.status === 'blocked' && !nonempty(m.blocked_reason)) issues.push(`COVERAGE_BLOCK_REASON_REQUIRED:${c.case_id}`);
    if (m.status === 'blocked' && selectedIds?.includes(c.case_id)) issues.push(`BLOCKED_COVERAGE_SELECTED:${c.case_id}`);
    mappings.push({ ...m, case_id: c.case_id });
  }
  const rows = scope.stages.map(s => {
    const mapped = mappings.filter(m => m.stage_id === s.id);
    if (s.disposition === 'required' && !mapped.length) issues.push(`BUSINESS_STAGE_UNCOVERED:${s.id}`);
    return { stage_id: s.id, disposition: s.disposition,
      case_ids: mapped.map(m => m.case_id), blocked_case_ids: mapped.filter(m => m.status === 'blocked').map(m => m.case_id),
      selected_case_ids: mapped.filter(m => selectedIds?.includes(m.case_id)).map(m => m.case_id),
      status: s.disposition === 'excluded' ? 'excluded' : !mapped.length ? 'uncovered' : mapped.some(m => m.status === 'blocked') ? 'blocked' : 'planned' };
  });
  return { status: issues.length ? 'gaps-found' : 'mapped', issues, stages: rows,
    requirement_complete: false, note: '设计映射与所选执行范围，不代表业务通过；阻塞及未选阶段仍属剩余范围。' };
}
module.exports = { profiles, profileSources, validateScope, validateRuleExclusions, auditCoverage };
