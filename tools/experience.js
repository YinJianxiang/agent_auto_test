'use strict';
const fs = require('node:fs'), path = require('node:path');
const { ROOT, readDocument, writeDocument, sha256File, hashDefinition } = require('./common');
const defaultStore = path.join(ROOT, '.test-workbench/experience');
const categories = ['business-rule', 'navigation', 'test-design', 'framework'];
const scopeKeys = ['systems', 'business_lines', 'pages', 'roles'];
function requireScope(scope) {
  if (!scope || scopeKeys.some(k => !Array.isArray(scope[k]) || scope[k].some(v => typeof v !== 'string' || !v.trim()))) throw Error('EXPERIENCE_SCOPE_REQUIRED');
}
function within(scope, task) {
  return scopeKeys.every(k => !scope[k].length || task[k]?.length && task[k].every(v => scope[k].includes(v)));
}
function reference(file) { return { file: path.resolve(file), sha256: sha256File(path.resolve(file)) }; }
function checkRef(ref) {
  if (!ref?.file || !ref.sha256 || !fs.existsSync(ref.file) || sha256File(ref.file) !== ref.sha256) throw Error('EXPERIENCE_SOURCE_CHANGED');
}
function requireKnowledgeContent(value) {
  if (value.content_kind && value.content_kind !== 'reusable-guidance') throw Error('EXPERIENCE_TEST_DATA_NOT_ALLOWED: keep task data in local task artifacts');
}
function capture(input, output) {
  if (fs.existsSync(output)) throw Error('EXPERIENCE_OUTPUT_EXISTS');
  const source = readDocument(input);
  requireKnowledgeContent(source);
  if (source.speaker !== 'user' || !source.message_id || !source.text?.trim()) throw Error('USER_GUIDANCE_SOURCE_REQUIRED');
  requireScope(source.scope);
  const value = { experience_version: 1, id: 'EXP-' + hashDefinition({ message_id: source.message_id, text: source.text, scope: source.scope }).slice(7, 23), version: 1,
    status: 'candidate', source: reference(input), original_guidance: source.text, scope: source.scope,
    category: null, trigger: null, action: source.text, exceptions: [], evidence: [],
    limitations: ['Literal user guidance captured; agent must classify and review applicability before publication.'] };
  writeDocument(output, value);
  return { status: 'NEEDS_EXPERIENCE_REVIEW', file: path.resolve(output), id: value.id };
}
function validate(entry) {
  requireKnowledgeContent(entry);
  if (entry.experience_version !== 1 || !/^EXP-[a-zA-Z0-9-]+$/.test(entry.id || '') || !Number.isInteger(entry.version) || entry.version < 1) throw Error('INVALID_EXPERIENCE_ID_VERSION');
  requireScope(entry.scope); checkRef(entry.source);
  const source = readDocument(entry.source.file);
  requireKnowledgeContent(source);
  if (source.speaker !== 'user' || source.text !== entry.original_guidance || !within(source.scope, entry.scope)) throw Error('EXPERIENCE_GUIDANCE_SCOPE_MISMATCH');
  if (!categories.includes(entry.category) || !entry.trigger?.trim() || !entry.action?.trim() || !Array.isArray(entry.exceptions)
    || !entry.review?.reviewer || !entry.review?.reason || !['candidate', 'user-confirmed', 'verified', 'invalidated'].includes(entry.status)) throw Error('EXPERIENCE_REVIEW_REQUIRED');
  if (entry.status === 'user-confirmed' && (entry.category !== 'business-rule' || entry.review.basis !== 'explicit-user-guidance')) throw Error('EXPLICIT_BUSINESS_GUIDANCE_REQUIRED');
  for (const ref of entry.evidence || []) checkRef(ref);
  if (entry.status === 'verified') {
    if (!entry.validation?.run || !entry.validation.case_id || !entry.validation.assertion_indices?.length) throw Error('EXPERIENCE_EXECUTION_PROOF_REQUIRED');
    checkRef(entry.validation.run);
    const run = readDocument(entry.validation.run.file), attempt = run.results?.[entry.validation.case_id]?.attempts?.at(-1);
    if (run.status !== 'completed' || run.summary?.outcome !== 'PASS' || !['cleaned','not-required'].includes(run.summary?.cleanup_status)
      || attempt?.outcome !== 'PASS' || attempt.evidence_mode !== 'live' || !attempt.completed_at) throw Error('EXPERIENCE_LIVE_CLEAN_RUN_REQUIRED');
    if (!entry.validation.source) throw Error('EXPERIENCE_CASE_SOURCE_REQUIRED');
    checkRef(entry.validation.source);
    const c = readDocument(entry.validation.source.file).cases?.find(c => c.case_id === entry.validation.case_id);
    if (!c || run.case_source_revision !== 'sha256:' + entry.validation.source.sha256) throw Error('EXPERIENCE_CASE_SOURCE_MISMATCH');
    for (const index of entry.validation.assertion_indices) {
      const action = c.actions?.[index];
      if (!Number.isInteger(index) || !action || !/^(expect-|assert-)/.test(action.action)
        || !attempt.actual?.action_results?.some(a => a.index === index && a.execution_status === 'passed' && a.action_revision === hashDefinition(action))) throw Error('EXPERIENCE_ASSERTION_PROOF_REQUIRED');
    }
  }
  return entry;
}
function list(store = defaultStore) {
  if (!fs.existsSync(store)) return [];
  return fs.readdirSync(store).filter(n => /^EXP-.*\.json$/.test(n)).map(n => ({ file: path.join(store,n), value: readDocument(path.join(store,n)) }));
}
function publish(input, store = defaultStore) {
  const value = validate(readDocument(input)), all = list(store).filter(x => x.value.id === value.id).sort((a,b) => b.value.version-a.value.version);
  if (value.version !== (all[0]?.value.version || 0) + 1) throw Error('EXPERIENCE_VERSION_MUST_ADVANCE');
  if (all.length && value.previous_revision !== hashDefinition(all[0].value)) throw Error('EXPERIENCE_PREVIOUS_REVISION_REQUIRED');
  fs.mkdirSync(store,{recursive:true});
  const file = path.join(store, `${value.id}-v${value.version}.json`);
  fs.writeFileSync(file, JSON.stringify(value,null,2)+'\n', { flag:'wx' });
  return { status: value.status, file, revision: hashDefinition(value), automatic_promotion: false };
}
function retrieve({ query, scope, store = defaultStore, output, evidence }) {
  requireScope(scope);
  if (!query?.trim()) throw Error('EXPERIENCE_QUERY_REQUIRED');
  if (fs.existsSync(output)) throw Error('EXPERIENCE_OUTPUT_EXISTS');
  const latest = new Map();
  for (const row of list(store)) if (!latest.has(row.value.id) || latest.get(row.value.id).value.version < row.value.version) latest.set(row.value.id,row);
  const candidates = [], unavailable = [];
  for (const row of latest.values()) {
    if (!within(row.value.scope,scope)) continue;
    try { validate(row.value); }
    catch { unavailable.push({ id:row.value.id, reason:'source-or-validation-proof-unavailable' }); continue; }
    // Scope filters only. Semantic relevance must be reviewed rather than guessed from keywords.
    candidates.push({ id:row.value.id, version:row.value.version, revision:hashDefinition(row.value), experience:row.value });
  }
  const packet = { operation:'experience_retrieval', query, scope, store: path.resolve(store), retrieved_at:new Date().toISOString(),
    ...(evidence ? { source_evidence: reference(evidence) } : {}),
    candidates, unavailable, review:null, limitations:['Local store adapter; query relevance requires agent review. No remote service contacted.'] };
  writeDocument(output,packet);
  return { status:'EXPERIENCE_REVIEW_REQUIRED', file:path.resolve(output), candidates:candidates.length, unavailable:unavailable.length };
}
function validateReview(packet) {
  if (packet.operation !== 'experience_retrieval') throw Error('EXPERIENCE_RETRIEVAL_REQUIRED');
  requireScope(packet.scope);
  if (!packet.query?.trim() || !Array.isArray(packet.candidates) || !Array.isArray(packet.unavailable)
    || !packet.review?.reviewer || !packet.review.reason || !Array.isArray(packet.review.decisions)) throw Error('EXPERIENCE_RETRIEVAL_REVIEW_REQUIRED');
  const ids = packet.candidates.map(c=>c.id);
  if (new Set(ids).size !== ids.length || packet.review.decisions.length !== ids.length || new Set(packet.review.decisions.map(d=>d.id)).size !== ids.length) throw Error('EXPERIENCE_DECISION_COVERAGE_REQUIRED');
  for (const candidate of packet.candidates) {
    if (candidate.revision !== hashDefinition(candidate.experience) || !within(candidate.experience.scope,packet.scope)) throw Error('EXPERIENCE_SNAPSHOT_MISMATCH');
    const d=packet.review.decisions.find(d=>d.id===candidate.id);
    if (!d?.reason || !['adopt','reference','reject'].includes(d.decision)) throw Error('EXPERIENCE_DECISION_REQUIRED');
    if (d.decision==='adopt' && !['verified','user-confirmed'].includes(candidate.experience.status)) throw Error('EXPERIENCE_CANDIDATE_CANNOT_BE_ADOPTED');
  }
  const adopted=packet.candidates.filter(c=>packet.review.decisions.some(d=>d.id===c.id&&d.decision==='adopt'));
  for (const a of adopted) for(const b of adopted) if(a.id!==b.id && a.experience.conflict_key && a.experience.conflict_key===b.experience.conflict_key
    && a.experience.action!==b.experience.action) throw Error('EXPERIENCE_CONFLICT_REQUIRES_RESOLUTION');
  return packet;
}
function validateFeedback(value, state) {
  if (value.operation !== 'experience_feedback' || !value.reviewer || !Array.isArray(value.items) || !value.reason
    || value.run_id !== state.artifacts.run.run_id || value.run_revision !== sha256File(state.artifacts.run.file)
    || value.knowledge_revision !== state.artifacts.knowledge.sha256) throw Error('CURRENT_EXPERIENCE_FEEDBACK_REQUIRED');
  const packet=validateReview(readDocument(state.artifacts.knowledge.file));
  const used=packet.review.decisions.filter(d=>d.decision!=='reject');
  if (value.items.length!==used.length || new Set(value.items.map(i=>i.id)).size!==used.length) throw Error('EXPERIENCE_FEEDBACK_COVERAGE_REQUIRED');
  for(const d of used) {
    const row=value.items.find(i=>i.id===d.id), snapshot=packet.candidates.find(c=>c.id===d.id);
    if(!row?.reason || row.revision!==snapshot.revision || !['supported','contradicted','inconclusive','not-applicable'].includes(row.result)) throw Error('EXPERIENCE_FEEDBACK_ITEM_REQUIRED');
    if (!row.evidence?.length) throw Error('EXPERIENCE_FEEDBACK_EVIDENCE_REQUIRED');
    for (const ref of row.evidence) checkRef(ref);
    if (!row.evidence.some(ref=>path.resolve(ref.file)===path.resolve(state.artifacts.run.file))) throw Error('EXPERIENCE_FEEDBACK_RUN_REQUIRED');
  }
  return value;
}
module.exports={ capture,publish,retrieve,validate,validateReview,validateFeedback,reference,defaultStore };
