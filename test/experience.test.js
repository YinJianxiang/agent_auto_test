'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {writeDocument,readDocument,hashDefinition}=require('../tools/common');
const api=require('../tools/experience');
function fixture(t) {
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'experience-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 const file=n=>path.join(dir,n), scope={systems:['demo'],business_lines:[],pages:['list'],roles:[]};
 writeDocument(file('message.json'),{speaker:'user',message_id:'m1',text:'Use the observed menu path for this list.',scope});
 api.capture(file('message.json'),file('candidate.json'));
 const e=readDocument(file('candidate.json'));Object.assign(e,{category:'navigation',trigger:'Fresh session enters list',review:{reviewer:'test agent',reason:'Literal scoped instruction'},exceptions:[]});
 const store=file('store');
 function publish(value=e){writeDocument(file('reviewed.json'),value);return api.publish(file('reviewed.json'),store);}
 function retrieve(){const out=file('packet-'+Date.now()+'.json');api.retrieve({query:'List test',scope,store,output:out});return {out,p:readDocument(out)};}
 return {file,scope,e,store,publish,retrieve};
}
test('guidance capture is literal and candidate-only; no semantic or execution approval is invented',t=>{
 const f=fixture(t);assert.equal(f.e.status,'candidate');assert.equal(f.e.category,'navigation');
 const raw=readDocument(f.file('candidate.json'));assert.equal(raw.category,null);assert.equal(raw.action,raw.original_guidance);
 assert.throws(()=>api.capture(f.file('message.json'),f.file('candidate.json')),/OUTPUT_EXISTS/);
});

test('task data is rejected at capture and publication, including reclassified source',t=>{
 const f=fixture(t), source=readDocument(f.file('message.json'));
 for(const kind of ['test-data','execution-evidence']) {
  writeDocument(f.file('data.json'),{...source,content_kind:kind});
  assert.throws(()=>api.capture(f.file('data.json'),f.file('blocked.json')),/TEST_DATA_NOT_ALLOWED/);
  assert.equal(fs.existsSync(f.file('blocked.json')),false);
  assert.throws(()=>f.publish({...f.e,content_kind:kind}),/TEST_DATA_NOT_ALLOWED/);
 }
 writeDocument(f.file('data.json'),{...source,content_kind:'test-data'});
 assert.throws(()=>f.publish({...f.e,source:api.reference(f.file('data.json'))}),/TEST_DATA_NOT_ALLOWED/);
 writeDocument(f.file('guidance.json'),{...source,content_kind:'reusable-guidance'});
 assert.equal(api.capture(f.file('guidance.json'),f.file('allowed.json')).status,'NEEDS_EXPERIENCE_REVIEW');
 assert.equal(fs.existsSync(f.store),false);
});
test('guidance cannot be widened or published without source and semantic review',t=>{
 const f=fixture(t);f.e.scope.pages=['list','other'];assert.throws(()=>f.publish(),/SCOPE_MISMATCH/);
 f.e.scope=f.scope;delete f.e.review;assert.throws(()=>f.publish(),/REVIEW_REQUIRED/);
});
test('candidate cannot be adopted and navigation cannot be declared user-confirmed business rule',t=>{
 const f=fixture(t);f.publish();const {p}=f.retrieve();p.review={reviewer:'agent',reason:'Scoped search',decisions:[{id:f.e.id,decision:'adopt',reason:'want reuse'}]};
 assert.throws(()=>api.validateReview(p),/CANDIDATE_CANNOT_BE_ADOPTED/);
 p.review.decisions[0].decision='reference';assert.equal(api.validateReview(p),p);
 f.e.status='user-confirmed';assert.throws(()=>f.publish(),/EXPLICIT_BUSINESS/);
});
test('explicit scoped business instruction is reusable without forcing duplicate user approval',t=>{
 const f=fixture(t);f.e.category='business-rule';f.e.status='user-confirmed';f.e.review.basis='explicit-user-guidance';f.publish();
 const {p}=f.retrieve();p.review={reviewer:'agent',reason:'Checked scope',decisions:[{id:f.e.id,decision:'adopt',reason:'Exact business scope'}]};assert.equal(api.validateReview(p),p);
});
test('a PASS label alone cannot verify an experience',t=>{
 const f=fixture(t);f.e.status='verified';assert.throws(()=>f.publish(),/EXECUTION_PROOF_REQUIRED/);
});
test('published lookup withholds duplicates, conflicting scopes, expired versions and invalid history',t=>{
  const f=fixture(t);
  const rule={...f.e,category:'business-rule',status:'user-confirmed',review:{...f.e.review,basis:'explicit-user-guidance'}};
  f.publish(rule);
  assert.equal(api.listPublished({store:f.store}).length,1);
  assert.throws(()=>f.publish({...rule,id:'EXP-other'}),/DUPLICATE/);
  const conflict={...rule,id:'EXP-other',action:'Different instruction.'};
  assert.equal(f.publish(conflict).warnings[0].reason,'conflict');
  assert.equal(api.listPublished({store:f.store}).length,0);
  f.publish({...conflict,version:2,previous_revision:hashDefinition(conflict),expires_at:'2000-01-01T00:00:00Z'});
  const p=api.readPublished({store:f.store});
  assert.deepEqual(p.published.map(x=>x.id),[rule.id]);
  assert.equal(p.warnings[0].reason,'expired');
  writeDocument(path.join(f.store,'EXP-other-v1.json'),{...conflict,action:'changed'});
  assert.equal(api.readPublished({store:f.store}).warnings[0].reason,'invalid-history');
});
test('observations cannot impersonate user guidance; sensitive input never becomes a candidate',t=>{
  const f=fixture(t), src={...readDocument(f.file('message.json')),speaker:'agent'};
  writeDocument(f.file('observation.json'),src);
  const source=api.reference(f.file('observation.json'));
  assert.throws(()=>f.publish({...f.e,source,category:'business-rule',status:'user-confirmed',review:{...f.e.review,basis:'explicit-user-guidance'}}),/EXPLICIT_BUSINESS/);
  writeDocument(f.file('observation.json'),{...src,text:'account_id=demo_only'});
  assert.throws(()=>api.capture(f.file('observation.json'),f.file('never.json')),/SENSITIVE/);
  assert.ok(!fs.existsSync(f.file('never.json')));
});
test('verified experience requires recorded assertions from the frozen source and does not expand its scope',t=>{
 const f=fixture(t),action={action:'expect-text',selector:'h1',text:'Target'};
 writeDocument(f.file('cases.json'),{cases:[{case_id:'C',actions:[action]}]});
 writeDocument(f.file('run.json'),{status:'completed',case_source_revision:'sha256:'+api.reference(f.file('cases.json')).sha256,
   summary:{outcome:'PASS',cleanup_status:'not-required'},results:{C:{attempts:[{outcome:'PASS',evidence_mode:'live',completed_at:'2026-10-21T00:00:00Z',actual:{action_results:[{index:0,execution_status:'passed',action_revision:hashDefinition(action)}]}}]}}});
 f.e.status='verified';f.e.validation={run:api.reference(f.file('run.json')),source:api.reference(f.file('cases.json')),case_id:'C',assertion_indices:[0]};
 assert.equal(f.publish().status,'verified');assert.deepEqual(f.e.scope,f.scope);
 f.e.validation.assertion_indices=[1];assert.throws(()=>api.validate(f.e),/ASSERTION_PROOF_REQUIRED/);
});
test('feedback pins run and experience snapshot and cannot silently promote a referenced candidate',t=>{
 const f=fixture(t);f.publish();const {p,out}=f.retrieve();
 p.review={reviewer:'agent',reason:'Reference uncertain navigation',decisions:[{id:f.e.id,decision:'reference',reason:'Needs execution verification'}]};writeDocument(out,p);
 writeDocument(f.file('run.json'),{run_id:'RUN-1',status:'completed'});
 const state={artifacts:{run:{file:f.file('run.json'),run_id:'RUN-1'},knowledge:{file:out,sha256:api.reference(out).sha256}}};
 const feedback={operation:'experience_feedback',reviewer:'agent',reason:'Local evidence reviewed',run_id:'RUN-1',run_revision:api.reference(f.file('run.json')).sha256,knowledge_revision:state.artifacts.knowledge.sha256,
 items:[{id:f.e.id,revision:p.candidates[0].revision,result:'inconclusive',reason:'No relevant assertion',evidence:[api.reference(f.file('run.json'))]}]};
 api.validateFeedback(feedback,state);assert.equal(f.retrieve().p.candidates[0].experience.status,'candidate');
 feedback.items=[];assert.throws(()=>api.validateFeedback(feedback,state),/COVERAGE_REQUIRED/);
 feedback.knowledge_revision='stale';assert.throws(()=>api.validateFeedback(feedback,state),/CURRENT_EXPERIENCE/);
});
test('new versions invalidate future adoption while frozen retrieval snapshots remain reproducible',t=>{
 const f=fixture(t);f.e.category='business-rule';f.e.status='user-confirmed';f.e.review.basis='explicit-user-guidance';f.publish();
 const {p}=f.retrieve();p.review={reviewer:'agent',reason:'Read snapshot',decisions:[{id:f.e.id,decision:'adopt',reason:'In scope'}]};
 const next={...f.e,version:2,status:'invalidated',previous_revision:hashDefinition(f.e)};f.publish(next);
 assert.equal(api.validateReview(p),p);
 const out=f.file('later.json');api.retrieve({query:'list',scope:f.scope,store:f.store,output:out});const later=readDocument(out);
 assert.equal(later.candidates[0].experience.status,'invalidated');
 later.review=p.review;assert.throws(()=>api.validateReview(later),/CANDIDATE_CANNOT_BE_ADOPTED/);
 assert.throws(()=>f.publish(next),/VERSION_MUST_ADVANCE/);
});
test('retrieval isolates scope, reports stale evidence and requires a reviewed no-match result',t=>{
 const f=fixture(t);f.publish();const out=f.file('other.json');
 api.retrieve({query:'other',scope:{...f.scope,pages:['other']},store:f.store,output:out});const p=readDocument(out);
 assert.equal(p.candidates.length,0);assert.throws(()=>api.validateReview(p),/REVIEW_REQUIRED/);
 p.review={reviewer:'agent',reason:'No relevant scoped knowledge; limitations retained',decisions:[]};assert.equal(api.validateReview(p),p);
 writeDocument(f.file('message.json'),{changed:true});const s=f.retrieve().p;assert.equal(s.unavailable.length,1);
});
test('adopting conflicting instructions requires resolution instead of silently merging',t=>{
 const f=fixture(t);f.e.category='business-rule';f.e.status='user-confirmed';f.e.review.basis='explicit-user-guidance';f.e.conflict_key='formula';f.publish();
 const other={...f.e,id:f.e.id+'-other',action:'A different scoped formula'};f.publish(other);
 const {p}=f.retrieve();p.review={reviewer:'agent',reason:'Review',decisions:p.candidates.map(c=>({id:c.id,decision:'adopt',reason:'Use'}))};
 assert.throws(()=>api.validateReview(p),/CONFLICT_REQUIRES_RESOLUTION/);
});
