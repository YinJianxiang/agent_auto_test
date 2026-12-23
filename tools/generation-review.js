'use strict';
const { evidence } = require('./requirement-contract');
const { hashDefinition } = require('./common');
const { caseDesignRevision, ruleRevision } = require('./requirement-understanding');
const text = v => typeof v === 'string' && !!v.trim();

// Exclude generation timestamps, summary and cached audit. Only the reviewer
// copies current_revision into reviewed_revision after checking the final design.
function reviewRevision(source, cases) {
  return hashDefinition({rules:(source.requirement_rules || []).map(ruleRevision),
    cases:cases.map(c=>[caseDesignRevision(c),c.metadata?.design_status,c.metadata?.test_inputs,
      c.metadata?.rule_definition_revisions,c.metadata?.requirement_contract?.revision]),
    experience:source.metadata?.experience_usage, profile:source.metadata?.test_design_profile_revision});
}

// Selection is authored by the agent. Only declared coverage and reuse can be
// checked mechanically; semantic equivalence is never inferred from case titles.
function auditTestSelection(selection, cases, ruleIds) {
  const issues = [], add = (code, id) => issues.push({ code, ...(id ? { id } : {}) });
  const list = value => Array.isArray(value) ? value : [];
  const byCase = new Map(cases.map(c => [c.case_id, c]));
  if (!selection) return { status: 'not-recorded', issues: [{ code: 'TEST_SELECTION_NOT_RECORDED' }] };
  if (selection.version !== 1) add('TEST_SELECTION_VERSION_UNSUPPORTED');
  if (!text(selection.reason)) add('TEST_SELECTION_REASON_REQUIRED');
  const partitions = list(selection.partitions), targets = new Map(), partitionIds = new Set();
  const checkCases = (entry, rules) => {
    const ids = list(entry.case_ids);
    if (!Array.isArray(entry.case_ids) || ids.some(id => !byCase.has(id))) add('SELECTION_CASE_REFERENCE_INVALID', entry.id);
    if (!['covered', 'pending', 'not-applicable'].includes(entry.status) || !text(entry.reason)) add('SELECTION_DECISION_REQUIRED', entry.id);
    if (entry.status === 'pending') add('SELECTION_PENDING', entry.id);
    if (entry.status === 'covered') {
      if (!ids.length) add('SELECTION_WITHOUT_CASE', entry.id);
      for (const id of ids) {
        const c = byCase.get(id);
        if (c?.metadata?.design_status === 'needs-confirmation') add('SELECTION_HAS_PENDING_CASE', entry.id);
        if (c && !rules.some(r => c.metadata?.rule_ids?.includes(r))) add('SELECTION_RULE_CASE_MISMATCH', entry.id);
      }
    }
  };
  if (!partitions.length) add('EQUIVALENCE_PARTITIONS_EMPTY');
  for (const p of partitions) {
    if (!p?.id || partitionIds.has(p.id)) { add('PARTITION_ID_INVALID', p?.id); continue; }
    partitionIds.add(p.id);
    const rules = list(p.rule_ids);
    if (!p.basis || !rules.length || rules.some(id => !ruleIds.has(id))) add('PARTITION_BASIS_REQUIRED', p.id);
    if (!list(p.classes).length) add('EQUIVALENCE_CLASSES_EMPTY', p.id);
    if (!Array.isArray(p.boundaries) || (!p.boundaries.length && !p.boundary_reason)) add('BOUNDARY_DECISION_REQUIRED', p.id);
    for (const [kind, entries] of [['class', list(p.classes)], ['boundary', list(p.boundaries)]]) for (const entry of entries) {
      if (!entry?.id || targets.has(entry.id)) { add('SELECTION_TARGET_ID_INVALID', entry?.id); continue; }
      targets.set(entry.id, { ...entry, kind, partition_id: p.id });
      if (!entry.expected || (kind === 'class' && !Object.hasOwn(entry, 'representative'))
        || (kind === 'boundary' && !list(entry.values).length)) add('SELECTION_SAMPLE_REQUIRED', entry.id);
      checkCases(entry, rules);
    }
  }
  for (const rule of ruleIds) if (!partitions.some(p => list(p?.rule_ids).includes(rule))) add('RULE_WITHOUT_PARTITION', rule);
  const interactions = new Map();
  if (!Array.isArray(selection.interactions)) add('INTERACTION_DECISION_REQUIRED');
  for (const interaction of list(selection.interactions)) {
    if (!interaction?.id || interactions.has(interaction.id)) { add('INTERACTION_ID_INVALID', interaction?.id); continue; }
    interactions.set(interaction.id, interaction);
    if (!interaction.reason || !list(interaction.partition_ids).length
      || interaction.partition_ids.some(id => !partitionIds.has(id))) add('INTERACTION_BASIS_REQUIRED', interaction.id);
    checkCases(interaction, [...ruleIds]);
  }
  const assignments = new Map(), signatures = new Map(), duplicates = [];
  for (const a of list(selection.case_assignments)) {
    if (!a?.case_id || !byCase.has(a.case_id) || assignments.has(a.case_id)) { add('SELECTION_ASSIGNMENT_INVALID', a?.case_id); continue; }
    assignments.set(a.case_id, a);
    const targetIds = list(a.target_ids), interactionIds = list(a.interaction_ids);
    if (!a.branch || (!targetIds.length && !interactionIds.length) || !Array.isArray(a.target_ids) || !Array.isArray(a.interaction_ids)
      || targetIds.some(id => !targets.has(id)) || interactionIds.some(id => !interactions.has(id))) add('SELECTION_ASSIGNMENT_INVALID', a.case_id);
    for (const id of targetIds) if (targets.has(id) && !list(targets.get(id).case_ids).includes(a.case_id)) add('SELECTION_ASSIGNMENT_MISMATCH', a.case_id);
    for (const id of interactionIds) if (interactions.has(id) && !list(interactions.get(id).case_ids).includes(a.case_id)) add('SELECTION_ASSIGNMENT_MISMATCH', a.case_id);
    const key = JSON.stringify([a.branch, [...new Set(targetIds)].sort(), [...new Set(interactionIds)].sort()]);
    const group = signatures.get(key) || []; group.push(a); signatures.set(key, group);
  }
  for (const [id, target] of [...targets, ...interactions]) for (const cid of list(target.case_ids)) {
    const a = assignments.get(cid), refs = target.kind ? list(a?.target_ids) : list(a?.interaction_ids);
    if (!refs.includes(id)) add('SELECTION_ASSIGNMENT_MISMATCH', cid);
  }
  for (const c of cases) if (c.metadata?.design_status !== 'needs-confirmation' && !assignments.has(c.case_id)) add('CASE_WITHOUT_SELECTION', c.case_id);
  for (const group of signatures.values()) if (group.length > 1) {
    const unexplained = group.slice(1).filter(a => !a.additional_value);
    if (unexplained.length) {
      duplicates.push({ case_ids: group.map(a => a.case_id), reason: '同一声明分支、等价类/边界及组合，重复用例未说明新增验证价值' });
      for (const a of unexplained) add('REDUNDANT_SELECTION_REVIEW_REQUIRED', a.case_id);
    }
  }
  return { status: issues.length ? 'gaps-found' : 'references-checked', partition_count: partitions.length,
    target_count: targets.size, assigned_case_count: assignments.size, duplicate_candidates: duplicates, issues,
    note: '仅检查声明的划分、样本和关联；等价性、分支差异及新增价值由Agent依据需求审阅。多个样本可以共用一次流程。' };
}

// Drafts remain writable. Readiness checks the Agent's declared inventory and
// references, not the business meaning of an assertion.
function auditGenerationReview(source, cases, { baseDir, rules = source.requirement_rules || [] } = {}) {
  const review = source.metadata?.generation_review;
  const current_revision = reviewRevision(source,cases);
  const issues = [];
  const add = (code, id) => issues.push({ code, ...(id ? { id } : {}) });
  const invalidSource = ref => {
    try { return !ref?.sha256 || Boolean(evidence(ref, baseDir).issue); }
    catch { return true; } // Unreadable evidence is a gap, not a draft write failure.
  };
  const note = '仅核对已声明清单与来源、规则、用例的关联；不证明清单穷尽、语义正确或测试通过。缺口不阻止保存草稿。';
  if (!review) return { status: 'not-recorded', issues: [{ code: 'GENERATION_REVIEW_NOT_RECORDED' }], note, current_revision, ready:false, eligible_case_ids:[] };
  if (![1, 2].includes(review.version)) add('REVIEW_VERSION_UNSUPPORTED');
  if (!text(review.reviewer) || !text(review.reason) || !Array.isArray(review.limitations)) add('SEMANTIC_REVIEW_NOT_RECORDED');
  if (!text(review.combination_reason)) add('COMBINATION_REASON_REQUIRED');
  const items = Array.isArray(review.items) ? review.items : [];
  if (!items.length) add('COVERAGE_INVENTORY_EMPTY');
  const ruleIds = new Set(rules.map(r => r.id));
  const byCase = new Map(cases.map(c => [c.case_id, c]));
  const seen = new Set();
  for (const item of items) {
    if (!item?.id) { add('ITEM_ID_REQUIRED'); continue; }
    if (seen.has(item.id)) add('ITEM_ID_DUPLICATED', item.id);
    seen.add(item.id);
    const itemRules = Array.isArray(item.rule_ids) ? item.rule_ids : [];
    const itemCases = Array.isArray(item.case_ids) ? item.case_ids : [];
    if (!text(item.description) || !text(item.reason)) add('ITEM_EXPLANATION_REQUIRED', item.id);
    if (!['covered', 'pending', 'not-applicable'].includes(item.status)) add('ITEM_STATUS_INVALID', item.id);
    if (!Array.isArray(item.source_refs) || !item.source_refs.length
      || item.source_refs.some(invalidSource)) add('ITEM_SOURCE_INVALID', item.id);
    if (!Array.isArray(item.rule_ids) || !item.rule_ids.length || item.rule_ids.some(id => !ruleIds.has(id))) add('ITEM_RULE_REFERENCE_INVALID', item.id);
    if (!Array.isArray(item.case_ids) || item.case_ids.some(id => !byCase.has(id))) add('ITEM_CASE_REFERENCE_INVALID', item.id);
    if (item.status === 'covered') {
      if (!item.case_ids?.length) add('COVERED_ITEM_WITHOUT_CASE', item.id);
      for (const id of itemCases) {
        const c = byCase.get(id);
        if (c && (c.metadata?.design_status === 'needs-confirmation'
          || !c.expected || !c.steps?.length)) add('COVERED_ITEM_HAS_PENDING_CASE', item.id);
      }
      for (const id of itemRules) if (!itemCases.some(cid => byCase.get(cid)?.metadata?.rule_ids?.includes(id))) add('ITEM_RULE_CASE_MISMATCH', item.id);
    }
    if (item.status === 'pending') add('ITEM_PENDING', item.id);
  }
  for (const id of ruleIds) if (!items.some(item => Array.isArray(item?.rule_ids) && item.rule_ids.includes(id))) add('RULE_OUTSIDE_COVERAGE_INVENTORY', id);
  const selection = auditTestSelection(review.test_selection, cases, ruleIds);
  if (review.version === 2 || review.test_selection) issues.push(...selection.issues);
  for (const c of require('./first-generation-quality').audit(cases).cases) {
    for (const code of c.issues) add(code, c.case_id);
  }
  for (const c of cases) for (const k of (Array.isArray(c.metadata?.first_generation_review?.knowledge_application) ? c.metadata.first_generation_review.knowledge_application : [])) {
    if (invalidSource(k)) add('FIRST_GENERATION_KNOWLEDGE_EVIDENCE_INVALID', c.case_id);
  }
  // Authored by the reviewing Agent, not inferred from reference checks.
  const stale = (text(review.summary) || review.reviewed_revision !== undefined) && review.reviewed_revision !== current_revision;
  if (stale) add('GENERATION_REVIEW_STALE');
  const summary = !stale && text(review.summary) ? review.summary.trim() : '';
  const covered = items.filter(i=>i?.status==='covered' && Array.isArray(i.case_ids) && Array.isArray(i.rule_ids));
  const samples = [...(Array.isArray(review.test_selection?.partitions)?review.test_selection.partitions:[])
    .flatMap(p=>[p?.classes,p?.boundaries].filter(Array.isArray).flat()),
    ...(Array.isArray(review.test_selection?.interactions)?review.test_selection.interactions:[])];
  // A pending label alone can mean an unfinished design. Only defer a named
  // external dependency or a direction already blocked by the rule contract.
  const deferred = new Set(cases.filter(c=>c.metadata?.design_status==='needs-confirmation' ||
    c.metadata?.first_generation_review?.resources?.some?.(r=>r?.status==='pending') ||
    c.metadata?.business_coverage?.some?.(m=>m?.status==='blocked')).map(c=>c.case_id));
  const pending = [...items,...samples].filter(i=>i?.status==='pending');
  const external = entry=>['confirmation','resource'].includes(entry.pending_kind);
  for (const entry of pending.filter(external)) if (Array.isArray(entry.case_ids)) entry.case_ids.forEach(id=>deferred.add(id));
  for (const entry of pending) {
    const ids=Array.isArray(entry.case_ids)?entry.case_ids:[];
    if (!external(entry) && (!ids.length || !ids.every(id=>deferred.has(id)))) add('PENDING_BASIS_REQUIRED',entry.id);
  }
  const eligible = cases.filter(c=>c.metadata?.design_status==='reviewed' && !deferred.has(c.case_id));
  for (const c of eligible) {
    if (!Array.isArray(c.metadata.rule_ids) || !c.metadata.rule_ids.length || !c.metadata.rule_ids.every(id=>covered.some(i=>i.rule_ids.includes(id) && i.case_ids.includes(c.case_id))))
      add('REVIEWED_CASE_WITHOUT_COVERAGE',c.case_id);
    if (!samples.some(s=>s?.status==='covered' && Array.isArray(s.case_ids) && s.case_ids.includes(c.case_id)))
      add('REVIEWED_CASE_WITHOUT_SAMPLE',c.case_id);
  }
  const blocking = issues.some(({code})=>code!=='ITEM_PENDING' && code!=='SELECTION_PENDING');
  const ready = Boolean(summary && review.version===2 && review.reviewed_revision===current_revision &&
    !blocking && eligible.length);
  return { status: issues.length ? 'gaps-found' : 'references-checked', item_count: items.length, issues, test_selection: selection, note,
    current_revision, ready, eligible_case_ids: ready ? eligible.map(c=>c.case_id) : [],
    ...(summary ? {summary} : {}) };
}

function requireReviewedCases(source, file, ids, rules) {
  const audit = auditGenerationReview(source,source.cases,{baseDir:require('node:path').dirname(file),rules});
  if (!audit.ready || ids.some(id=>!audit.eligible_case_ids.includes(id))) throw Error('GENERATION_REVIEW_REQUIRED');
}

module.exports = { auditGenerationReview, auditTestSelection, requireReviewedCases };
