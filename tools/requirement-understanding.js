'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { ROOT, hashDefinition, sha256File, writeDocument } = require('./common');
const { evidence } = require('./requirement-contract');

const dimensions = ['actors', 'preconditions', 'main_flow', 'exceptions', 'business_rules', 'field_constraints', 'states', 'permissions', 'data_dependencies', 'cross_systems'];
const scopeFields = ['systems', 'business_lines', 'pages', 'roles'];
const isUnderstanding = catalog => catalog?.understanding_version === 1;
const strings = value => Array.isArray(value) && value.every(s => typeof s === 'string' && s.trim());

function ruleRevision(rule) {
  const { review, case_ids, ...definition } = rule;
  return hashDefinition(definition);
}

function caseDesignRevision(c) {
  return hashDefinition({ case_id: c.case_id, title: c.title, steps: c.steps, preconditions: c.preconditions,
    ...(c.test_design ? {test_design:c.test_design} : {}),
    ...(c.metadata?.first_generation_review_required ? { first_generation_review: c.metadata.first_generation_review || null } : {}),
    ...(c.metadata?.business_coverage ? {business_coverage:c.metadata.business_coverage} : {}),
    expected: c.expected, scope: c.metadata?.requirement_scope, rule_ids: c.metadata?.rule_ids });
}

function scopeIssues(scope) {
  const issues = [];
  if (!scope || typeof scope !== 'object') return ['RULE_SCOPE_REQUIRED'];
  for (const field of scopeFields) if (!strings(scope[field])) issues.push(`SCOPE_ARRAY_REQUIRED:${field}`);
  if (!scope.systems?.length || !scope.pages?.length) issues.push('SYSTEM_AND_PAGE_SCOPE_REQUIRED');
  return issues;
}

function ruleUnderstandingIssues(rule, catalog, baseDir = ROOT) {
  const issues = scopeIssues(rule.scope), pins = [];
  if (!['explicit', 'inferred', 'extension'].includes(rule.origin)) issues.push('RULE_ORIGIN_REQUIRED');
  if (rule.review?.definition_revision !== ruleRevision(rule)) issues.push('RULE_DEFINITION_REVIEW_STALE');
  if (rule.origin !== 'explicit') {
    const refs = rule.review?.confirmation_refs || [];
    const checks = refs.map(ref => evidence(ref, baseDir));
    checks.forEach(check => { if (check.pin) pins.push(check.pin); });
    if (!checks.length || refs.some(ref => !ref.sha256) || checks.some(c => c.issue)) issues.push('BUSINESS_CONFIRMATION_EVIDENCE_REQUIRED');
  }
  if (!(rule.evidence_refs || []).every(ref => ref.sha256)) issues.push('PINNED_RULE_EVIDENCE_REQUIRED');
  for (const ref of rule.evidence_refs || []) {
    const doc = (catalog.documents || []).find(d => d.file && require('./common').artifactPath(d.file,baseDir) === require('./common').artifactPath(ref.file,baseDir));
    if (doc && (doc.truncated || ['PARTIAL', 'FAILED'].includes(doc.acquisition_status))) issues.push('INCOMPLETE_RULE_SOURCE');
  }
  for (const id of rule.depends_on || []) if (!(catalog.rules || []).some(r => r.id === id)) issues.push(`RULE_DEPENDENCY_MISSING:${id}`);
  for (const issue of catalog.open_questions || []) {
    if (issue.rule_ids?.length && !issue.rule_ids.includes(rule.id)) continue;
    if (issue.status !== 'resolved') { issues.push(`UNRESOLVED_QUESTION:${issue.id}`); continue; }
    const check = evidence(issue.resolution_ref, baseDir);
    if (check.pin) pins.push(check.pin);
    if (!issue.reviewer || !issue.reason || check.issue) issues.push(`QUESTION_RESOLUTION_REQUIRED:${issue.id}`);
  }
  for (const id of rule.required_reviews || []) {
    const item = (catalog.review_items || []).find(item => item.id === id);
    if (!item || item.status !== 'reviewed' || !item.reviewer || !item.reason || !item.file || !item.sha256) { issues.push(`EVIDENCE_REVIEW_REQUIRED:${id}`); continue; }
    const file = require('./common').artifactPath(item.file,baseDir);
    if (!fs.existsSync(file) || sha256File(file) !== item.sha256.replace(/^sha256:/, '')) issues.push(`EVIDENCE_REVIEW_STALE:${id}`);
    else pins.push({ file, sha256: sha256File(file) });
  }
  // This is a structural warning, not natural-language contradiction detection.
  // Only compare decisions explicitly annotated by the analyst.
  if (rule.decision?.key && rule.decision?.when !== undefined) {
    const other = catalog.rules.find(r => r.id !== rule.id && r.decision?.key === rule.decision.key
      && hashDefinition(r.scope || {}) === hashDefinition(rule.scope || {}) && hashDefinition(r.decision?.when ?? null) === hashDefinition(rule.decision.when)
      && hashDefinition(r.decision?.value ?? null) !== hashDefinition(rule.decision.value ?? null));
    if (other) issues.push(`CONFLICTING_DECISION:${other.id}`);
  }
  return { issues, pins };
}

function compareUnderstanding(current, previous) {
  const old = new Map((previous.rules || []).map(r => [r.id, r]));
  const changes = (current.rules || []).map(r => {
    const prior = old.get(r.id); old.delete(r.id);
    return { rule_id: r.id, status: !prior ? 'added' : ruleRevision(prior) === ruleRevision(r) ? 'unchanged' : 'changed',
      affected_case_ids: [...new Set([...(prior?.case_ids || []), ...(r.case_ids || [])])] };
  });
  for (const r of old.values()) changes.push({ rule_id: r.id, status: 'removed', affected_case_ids: r.case_ids || [] });
  return changes;
}

function inspectUnderstanding(catalog, options = {}) {
  if (!isUnderstanding(catalog)) throw Error('UNDERSTANDING_CATALOG_REQUIRED');
  if (!Array.isArray(catalog.rules) || !Array.isArray(catalog.documents)) throw Error('UNDERSTANDING_ARRAYS_REQUIRED');
  if (catalog.business_context!=null) require('./knowledge/scenarios').validate(catalog.business_context,catalog);
  const { compileRequirementContract } = require('./requirement-contract');
  const contract = catalog.rules.length ? compileRequirementContract(catalog, options) : null;
  const assessment = Object.fromEntries(dimensions.map(name => [name, catalog.assessment?.[name] || { status: 'unassessed' }]));
  const pending = dimensions.filter(name => !['reviewed', 'not-applicable'].includes(assessment[name].status) || !assessment[name].reason);
  const ruleIds = new Set(catalog.rules.map(r => r.id));
  const dependencies = catalog.rules.flatMap(r => (r.depends_on || []).filter(id => !ruleIds.has(id)).map(id => ({ rule_id: r.id, missing_rule_id: id })));
  const report = { operation: 'requirement_understanding_check', status: !contract || contract.rules.some(r => r.status !== 'confirmed') ? 'NEEDS_REVIEW' : 'RULES_REVIEWED',
    inventory_complete: Boolean(contract?.inventory_complete) && !pending.length && !dependencies.length,
    rules: (contract?.rules || []).map(r => ({ id: r.id, status: r.status, issues: r.issues, definition_revision: ruleRevision(catalog.rules.find(x => x.id === r.id)) })),
    pending_dimensions: pending, missing_dependencies: dependencies, documents: contract?.documents || [],
    note: '语义由当前Agent或业务人员审阅；工具核对来源、范围、确认记录与结构，不能凭关键词确认业务规则。' };
  if (options.previous) report.changes = compareUnderstanding(catalog, options.previous);
  return { report, contract };
}

function scaffoldUnderstanding(evidenceFile, outputFile, options = {}) {
  evidenceFile=require('./output-store').resolve(evidenceFile);
  outputFile=require('./output-store').resolve(outputFile);
  if (fs.existsSync(outputFile)) throw Error('UNDERSTANDING_OUTPUT_EXISTS');
  const packet = JSON.parse(fs.readFileSync(evidenceFile, 'utf8'));
  if (packet.operation !== 'requirement_document_fetch' || !packet.requirement_documents?.some(d => d.content)) throw Error('READABLE_DOCUMENT_EVIDENCE_REQUIRED');
  const sourceDir = outputFile + '.sources';
  if (fs.existsSync(sourceDir)) throw Error('UNDERSTANDING_SOURCES_EXIST');
  fs.mkdirSync(sourceDir, { recursive: true });
  const documents = packet.requirement_documents.filter(d => d.content).map((doc, index) => {
    const file = path.resolve(sourceDir, `document-${index + 1}.md`); fs.writeFileSync(file, doc.content);
    return { file, sha256: sha256File(file), source_url: doc.meta?.url, source_document_id: doc.id,
      acquisition_status: doc.status, truncated: Boolean(doc.meta?.truncated), context: [], links: [] };
  });
  const catalog = { understanding_version: 1, title: options.title || packet.requirement_documents[0]?.meta?.title || '需求业务规则清单',
    scope: '待Agent依据正文与原型明确，不能自动扩展页面范围', complete: false,
    source_packet: { file: path.resolve(evidenceFile), sha256: sha256File(evidenceFile), status: packet.status },
    documents, business_context:{scenarios:[]}, assessment: Object.fromEntries(dimensions.map(name => [name, { status: 'unassessed', reason: '' }])),
    rules: [], open_questions: [], review_items: (packet.review_items || []).map((item, i) => {
      const asset = (packet.assets || []).find(a => a.id === item.asset_id);
      return { ...item, id: `REVIEW-${i + 1}`, status: 'pending', ...(asset?.file ? { file: require('./output-store').resolve(asset.file), sha256: asset.sha256 } : {}) };
    }),
    review_instructions: ['当前Agent阅读全部来源及原型后填写rules；没有自动批准的规则。','理解时按 docs/knowledge.md 填 business_context.scenarios，分别关联媒体、动作与限制；未知留空，非规则或授权。', '每条规则填写scope、origin、preconditions、inputs、expected及evidence_refs。',
      '明确规则由Agent记录review；歧义、推断、扩展或缺失预期只对相应项请求业务确认，保留confirmation_refs。',
      '确认后review.definition_revision必须等于rules-check返回的definition_revision；变更规则后重新审阅。',
      '不适用的维度注明not-applicable及原因，不虚构状态机或权限矩阵。'] };
  writeDocument(outputFile, catalog);
  return { operation: 'requirement_understanding_scaffold', status: 'NEEDS_ANALYST', file: outputFile, documents: documents.length, rules: 0 };
}

function scopeContains(ruleScope, selectedScope) {
  return !scopeIssues(selectedScope).length && scopeFields.every(field => selectedScope[field].every(v => ruleScope[field]?.includes(v))
    && (!ruleScope[field]?.length || selectedScope[field].length > 0));
}

module.exports = { dimensions, scopeFields, isUnderstanding, ruleRevision, caseDesignRevision, scopeIssues,
  ruleUnderstandingIssues, inspectUnderstanding, scaffoldUnderstanding, scopeContains, compareUnderstanding };
