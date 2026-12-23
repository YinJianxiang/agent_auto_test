'use strict';
const fs = require('node:fs'), path = require('node:path');
const { ROOT, readDocument, writeDocument, sha256File, hashDefinition } = require('./common');
const defaultStore = path.join(ROOT, '.test-workbench/experience');
const categories = ['business-rule','navigation','test-design','framework','test-method','data-preparation','troubleshooting','boundary','assertion','media-difference','business-line-difference'];
const {requireScope,within,expired,text,formal,requireReusable,checkContent,relation,warnings}=require('./experience-governance');
const {resolve} = require('./output-store');
function reference(file) { return { file: resolve(file), sha256: sha256File(file) }; }
function checkRef(ref) {
  if (!ref?.file || !ref.sha256 || !fs.existsSync(resolve(ref.file)) || sha256File(ref.file) !== ref.sha256) throw Error('EXPERIENCE_SOURCE_CHANGED');
}
function requireKnowledgeContent(value) {
  if (value.content_kind && value.content_kind !== 'reusable-guidance') throw Error('EXPERIENCE_TEST_DATA_NOT_ALLOWED: keep task data in local task artifacts');
}
function capture(input, output) {
  output = resolve(output);
  if (fs.existsSync(output)) throw Error('EXPERIENCE_OUTPUT_EXISTS');
  const source = readDocument(input);
  requireKnowledgeContent(source);
  if (!['user','agent'].includes(source.speaker) || !source.message_id || !text(source.text)) throw Error('USER_GUIDANCE_SOURCE_REQUIRED');
  requireScope(source.scope);
  requireReusable(source.text,Object.values(source.scope));
  const value = { experience_version: 1, id: 'EXP-' + hashDefinition({ message_id: source.message_id, text: source.text, scope: source.scope }).slice(7, 23), version: 1,
    status: 'candidate', source: reference(input), original_guidance: source.text, scope: source.scope,
    category: null, trigger: null, action: source.text, exceptions: [], evidence: [],
    limitations: [source.speaker==='user' ? 'Literal user guidance captured; agent must classify and review applicability before publication.' : 'Agent observation only; not explicit user guidance.'] };
  writeDocument(output, value);
  return { status: 'NEEDS_EXPERIENCE_REVIEW', file: path.resolve(output), id: value.id };
}
function validate(entry) {
  requireKnowledgeContent(entry);
  if (entry.experience_version !== 1 || !/^EXP-[a-zA-Z0-9-]+$/.test(entry.id || '') || !Number.isInteger(entry.version) || entry.version < 1) throw Error('INVALID_EXPERIENCE_ID_VERSION');
  requireScope(entry.scope); checkRef(entry.source); expired(entry);
  const source = readDocument(entry.source.file);
  requireKnowledgeContent(source); requireScope(source.scope);
  if (!['user','agent'].includes(source.speaker) || !source.message_id || source.text !== entry.original_guidance || !within(source.scope, entry.scope)) throw Error('EXPERIENCE_GUIDANCE_SCOPE_MISMATCH');
  if (!categories.includes(entry.category) || !entry.trigger?.trim() || !entry.action?.trim() || !Array.isArray(entry.exceptions)
    || !entry.review?.reviewer || !entry.review?.reason || !['candidate', 'user-confirmed', 'verified', 'invalidated'].includes(entry.status)) throw Error('EXPERIENCE_REVIEW_REQUIRED');
  checkContent(entry);
  if (entry.status === 'user-confirmed' && (source.speaker!=='user' || entry.category !== 'business-rule' || entry.review.basis !== 'explicit-user-guidance')) throw Error('EXPLICIT_BUSINESS_GUIDANCE_REQUIRED');
  for (const ref of entry.evidence || []) checkRef(ref);
  if (entry.status === 'verified') {
    if (entry.category==='business-rule') throw Error('EXPLICIT_BUSINESS_GUIDANCE_REQUIRED');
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
// Never fall back to an older rule when the newest revision cannot be read.
function inventory(store,scope) {
  if (scope) requireScope(scope);
  const groups=new Map(), entries=[], unavailable=[], latest=new Map();
  for (const name of fs.existsSync(store)?fs.readdirSync(store).sort():[]) {
    const match=/^(EXP-[a-zA-Z0-9-]+)-v([1-9]\d*)\.json$/.exec(name);
    if (!match) continue;
    const [,id,version]=match;
    if (!groups.has(id)) groups.set(id,[]);
    groups.get(id).push({version:Number(version),file:path.join(store,name)});
  }
  for (const [id,rows] of groups) {
    rows.sort((a,b)=>a.version-b.version);
    const version=rows.at(-1).version;
    let value, reason='invalid-history';
    try {
      for (const row of rows) {
        const e=readDocument(row.file);
        if (e.id!==id || e.version!==row.version || e.version!==(value?.version||0)+1 || value && e.previous_revision!==hashDefinition(value)) throw Error('INVALID_HISTORY');
        value=e;
      }
      latest.set(id,value);
      requireScope(value.scope);
      if (scope && !within(value.scope,scope)) continue;
      reason='source-or-validation-proof-unavailable';
      validate(value);
      if (expired(value)) unavailable.push({id,version,reason:'expired'});
      else entries.push(value);
    } catch (err) {
      unavailable.push({id,version,reason:err.message==='EXPERIENCE_SENSITIVE_CONTENT'?'sensitive':reason});
    }
  }
  return {entries,latest,unavailable};
}
function readPublished({store=defaultStore,scope}={}) {
  const {entries,unavailable}=inventory(store,scope);
  const current=entries.filter(formal), issues=warnings(current);
  for (const {id,version,status} of entries) if (status==='invalidated') issues.push({id,version,reason:'invalidated'});
  const blocked=new Set(issues.filter(w=>w.reason==='conflict' || w.reason==='duplicate' && w.id>w.related_id).map(w=>w.id));
  const published=current.filter(e=>!blocked.has(e.id)).map(e=>({
    id:e.id,version:e.version,revision:hashDefinition(e),status:e.status,category:e.category,scope:e.scope,
    trigger:e.trigger,action:e.action,exceptions:e.exceptions,expires_at:e.expires_at??null,source_sha256:e.source.sha256
  }));
  return {published,warnings:[...unavailable,...issues]};
}
function listPublished(options) {return readPublished(options).published;}
function publish(input, store = defaultStore) {
  const value = validate(readDocument(input)), {latest,entries,unavailable}=inventory(store), previous=latest.get(value.id);
  if (unavailable.some(w=>w.id===value.id && w.reason==='invalid-history')) throw Error('EXPERIENCE_INVALID_HISTORY');
  if (value.version !== (previous?.version || 0) + 1) throw Error('EXPERIENCE_VERSION_MUST_ADVANCE');
  if (previous && value.previous_revision !== hashDefinition(previous)) throw Error('EXPERIENCE_PREVIOUS_REVISION_REQUIRED');
  const issues=[];
  if (value.status!=='invalidated' && !expired(value)) for (const other of entries) {
    if (value.id===other.id || other.status==='invalidated') continue;
    const reason=relation(value,other);
    if (reason==='duplicate') throw Error('EXPERIENCE_DUPLICATE_USE_EXISTING_VERSION');
    if (reason) issues.push({id:value.id,version:value.version,reason,related_id:other.id});
  }
  fs.mkdirSync(store,{recursive:true});
  const file = path.join(store, `${value.id}-v${value.version}.json`);
  fs.writeFileSync(file, JSON.stringify(value,null,2)+'\n', { flag:'wx' });
  return { status: value.status, file, revision: hashDefinition(value), warnings:issues, automatic_promotion: false };
}
function retrieve({ query, scope, store = defaultStore, output, evidence }) {
  requireScope(scope);
  if (!query?.trim()) throw Error('EXPERIENCE_QUERY_REQUIRED');
  output = resolve(output);
  if (fs.existsSync(output)) throw Error('EXPERIENCE_OUTPUT_EXISTS');
  const {entries,unavailable}=inventory(store,scope);
  const candidates=entries.map(e=>({id:e.id,version:e.version,revision:hashDefinition(e),experience:e}));
  const packet = { operation:'experience_retrieval', query, scope, store: path.resolve(store), retrieved_at:new Date().toISOString(),
    ...(evidence ? { source_evidence: reference(evidence) } : {}),
    candidates, unavailable, governance_version:1, warnings:warnings(entries.filter(e=>e.status!=='invalidated')),
    review:null, limitations:['Local store adapter; query relevance requires agent review. No remote service contacted.'] };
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
    requireScope(candidate.experience.scope);
    if (candidate.id!==candidate.experience.id || candidate.version!==candidate.experience.version || candidate.revision !== hashDefinition(candidate.experience) || !within(candidate.experience.scope,packet.scope)) throw Error('EXPERIENCE_SNAPSHOT_MISMATCH');
    const d=packet.review.decisions.find(d=>d.id===candidate.id);
    if (!d?.reason || !['adopt','reference','reject'].includes(d.decision)) throw Error('EXPERIENCE_DECISION_REQUIRED');
    if (d.decision==='adopt' && !['verified','user-confirmed'].includes(candidate.experience.status)) throw Error('EXPERIENCE_CANDIDATE_CANNOT_BE_ADOPTED');
    if (d.decision==='adopt' && candidate.experience.expires_at!==undefined && (!Number.isFinite(Date.parse(packet.retrieved_at)) || expired(candidate.experience,Date.parse(packet.retrieved_at)))) throw Error('EXPERIENCE_EXPIRED');
  }
  const adopted=packet.candidates.filter(c=>packet.review.decisions.some(d=>d.id===c.id&&d.decision==='adopt'));
  if (packet.governance_version && warnings(adopted.map(c=>c.experience)).some(w=>w.reason!=='similar')) throw Error('EXPERIENCE_CONFLICT_REQUIRES_RESOLUTION');
  for (const a of adopted) for(const b of adopted) if(a.id!==b.id && a.experience.conflict_key && a.experience.conflict_key===b.experience.conflict_key
    && a.experience.action!==b.experience.action) throw Error('EXPERIENCE_CONFLICT_REQUIRES_RESOLUTION');
  return packet;
}
function validateFeedback(value, state) {
  if (value.operation !== 'experience_feedback' || !value.reviewer || !Array.isArray(value.items) || !value.reason
    || value.run_id !== state.artifacts.run.run_id || value.run_revision !== sha256File(state.artifacts.run.file)
    || value.knowledge_revision !== state.artifacts.knowledge.sha256) throw Error('CURRENT_EXPERIENCE_FEEDBACK_REQUIRED');
  checkRef(state.artifacts.knowledge);
  const packet=validateReview(readDocument(state.artifacts.knowledge.file));
  const used=packet.review.decisions.filter(d=>d.decision!=='reject');
  if (value.items.length!==used.length || new Set(value.items.map(i=>i.id)).size!==used.length) throw Error('EXPERIENCE_FEEDBACK_COVERAGE_REQUIRED');
  for(const d of used) {
    const row=value.items.find(i=>i.id===d.id), snapshot=packet.candidates.find(c=>c.id===d.id);
    if(!row?.reason || row.revision!==snapshot.revision || !['supported','contradicted','inconclusive','not-applicable'].includes(row.result)) throw Error('EXPERIENCE_FEEDBACK_ITEM_REQUIRED');
    if (!row.evidence?.length) throw Error('EXPERIENCE_FEEDBACK_EVIDENCE_REQUIRED');
    for (const ref of row.evidence) checkRef(ref);
    if (!row.evidence.some(ref=>resolve(ref.file)===resolve(state.artifacts.run.file))) throw Error('EXPERIENCE_FEEDBACK_RUN_REQUIRED');
  }
  return value;
}
function feedback(workflow) {
  const state=readDocument(workflow), ref=state.artifacts?.feedback;
  checkRef(ref);
  const value=validateFeedback(readDocument(ref.file),state);
  const packet=readDocument(state.artifacts.knowledge.file);
  const items=value.items.map(({id,revision,result})=>({id,revision,result,
    decision:packet.review.decisions.find(d=>d.id===id).decision,
    next:({supported:'retain-scope',contradicted:'review-revision-or-invalidation',inconclusive:'collect-evidence','not-applicable':'review-scope'})[result]}));
  return {operation:'experience_feedback_review',feedback_sha256:ref.sha256,items,automatic_promotion:false};
}
module.exports={ capture,publish,retrieve,validate,validateReview,validateFeedback,feedback,readPublished,listPublished,reference,defaultStore };
