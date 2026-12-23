'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),{randomUUID}=require('node:crypto');
const {ROOT,writeDocument,readDocument,sha256File}=require('../tools/common'),flow=require('../tools/agent-workflow');
function setup(t,fail=false,options={}){const dir=fs.mkdtempSync(path.join(ROOT,'.test-workbench/v4-lifecycle-')),file=n=>path.join(dir,n),workflow=file('workflow.json'),ref=f=>({file:f,sha256:sha256File(f)});t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));flow.initWorkflow(workflow,options);writeDocument(file('evidence.json'),{operation:'requirement_document_fetch',requirement_documents:[{id:'d',status:'FETCHED',content:'Project page must display Project.'}]});flow.recordArtifact(workflow,'evidence',file('evidence.json'));require('../tools/experience').retrieve({query:'fixture',scope:{systems:['dasheng'],business_lines:[],pages:['Project'],roles:[]},store:file('empty'),output:file('knowledge.json'),evidence:file('evidence.json')});let k=readDocument(file('knowledge.json'));k.review={reviewer:'tester',reason:'Empty local fixture scope',decisions:[]};writeDocument(file('knowledge.json'),k);flow.recordArtifact(workflow,'knowledge',file('knowledge.json'));writeDocument(file('scope.json'),{version:1,profile:'custom',systems:['dasheng'],stages:[{id:'heading',disposition:'required'}],sources:[ref(file('evidence.json'))],rule_exclusions:[],review:{reviewer:'tester',reason:'Single local heading'}});flow.recordArtifact(workflow,'scope',file('scope.json'));const understanding=require('../tools/requirement-understanding');understanding.scaffoldUnderstanding(file('evidence.json'),file('rules.json'));const catalog=readDocument(file('rules.json')),doc=catalog.documents[0],rule={id:'H',module:'Project',scope:{systems:['dasheng'],business_lines:[],pages:['Project'],roles:[]},origin:'explicit',preconditions:[],inputs:[],expected:'Project heading',evidence_refs:[{file:doc.file,sha256:sha256File(doc.file),line:1,quote:'Project page must display Project.'}]};rule.review={status:'confirmed',reviewer:'tester',reason:'Literal requirement',definition_revision:understanding.ruleRevision(rule)};catalog.rules=[rule];writeDocument(file('rules.json'),catalog);flow.recordArtifact(workflow,'rules',file('rules.json'));
writeDocument(file('systems.json'),{systems:{dasheng:{classifier:{explicit:['dasheng']}}}});writeDocument(file('input.json'),{title:'dasheng',metadata:{target_system:'dasheng',rule_catalog:file('rules.json'),generate_from_rule_catalog:true}});require('../tools/case-generator').generateCaseSource(file('input.json'),file('cases.json'),{projectConfig:file('systems.json')});let cases=readDocument(file('cases.json'));assert.equal(cases.cases.length,1);const c=cases.cases[0],review={reviewer:'tester',reason:'Observed local data URI with literal heading'};c.test_design={version:1,prerequisites:[],review,steps:[{step_id:'S1',purpose:'Verify local heading text',requires:[],input:null,operation:{target:'Project heading',description:'Open local literal heading and compare text',allowed_actions:['goto','expect-text']},completion:'Heading visible and equal to Project',expected:'Project heading',rule_ids:['H'],verification:'Compare independent Project literal',evidence:['screenshot'],on_precondition_failure:'stop'}]};c.metadata.business_coverage=[{stage_id:'heading',status:'planned',application:'Validate local heading',step_ids:['S1']}];require('./helpers/first-generation-review')(c);c.metadata.design_revision=understanding.caseDesignRevision(c);writeDocument(file('cases.json'),cases);
const draft=flow.recordArtifact(workflow,'cases',file('cases.json'));
if(options['cases-only']||options.draft) return {file,workflow,c,step:draft};
require('./helpers/generation-review')(cases);
writeDocument(file('reviewed.json'),cases);
const bind=flow.recordArtifact(workflow,'cases',file('reviewed.json'));
assert.ok(bind.planning.recordable_stages.includes('bound'));
assert.equal(bind.stage,'bind');
assert.deepEqual(bind.eligible_case_ids,[c.case_id]);
const actions=[{action:'goto',url:fail?'data:text/html,<h1>Wrong</h1>':'data:text/html,<h1>Project</h1>'},{action:'expect-text',selector:'h1',text:'Project'}];writeDocument(file('binding.json'),{case_source_revision:'sha256:'+sha256File(file('reviewed.json')),cases:[{case_id:c.case_id,scope:c.metadata.requirement_scope,review,actions,verification:{level:'business',bindings:[{rule_id:'H',kind:'presentation',assertion_indices:[1],oracle:{kind:'requirement',description:'Literal Project heading from reviewed requirement',rule_ids:['H']},review}]},step_bindings:[{step_id:'S1',target:'Project heading',action_indices:[0,1],assertion_indices:[1],review}]}]});require('../tools/requirement-case-binding').bindRequirementCases(file('reviewed.json'),file('binding.json'),file('bound.json'));const step=flow.recordArtifact(workflow,'bound',file('bound.json'));return{dir,file,workflow,ref,c,step};}
test('v4 cannot create a task before scoped preparation; stale preparation is rejected',t=>{const f=setup(t);assert.equal(f.step.stage,'preparation');assert.deepEqual(f.step.skills, [
  { path: 'skills/test-execution-preflight/SKILL.md' },
  { path: 'skills/test-data/SKILL.md', when: '当前阶段需要准备或核验业务测试数据' }
]);assert.equal(readDocument(f.workflow).workflow_version,4);const prep={bound_revision:sha256File(f.file('bound.json')),reviewer:'tester',reason:'Synthetic read-only local page',cases:[{case_id:f.c.case_id,checks:['session','data','controls','initial-state'].map(id=>({id,status:'not-applicable',reason:'No remote system or mutable business objects in this fixture'}))}]};writeDocument(f.file('preparation.json'),prep);assert.equal(flow.recordArtifact(f.workflow,'preparation',f.file('preparation.json')).stage,'task');prep.bound_revision='stale';writeDocument(f.file('bad-preparation.json'),prep);assert.throws(()=>flow.recordArtifact(f.workflow,'preparation',f.file('bad-preparation.json')),/CURRENT_PREPARATION/);});
test('v4 completed run plus diagnosis and feedback still requires closeout, including failed runs',async t=>{for(const fail of [false,true]){const f=setup(t,fail),state=readDocument(f.workflow);writeDocument(f.file('preparation.json'),{bound_revision:state.artifacts.bound.sha256,reviewer:'tester',reason:'Only local literal fixture',cases:[{case_id:f.c.case_id,checks:['session','data','controls','initial-state'].map(id=>({id,status:'not-applicable',reason:'Local read-only fixture'}))}]});flow.recordArtifact(f.workflow,'preparation',f.file('preparation.json'));const task=require('../tools/test-task-state').createTestTask({schema_version:1,test_task_id:'CLOSEOUT-'+randomUUID(),title:'Local workflow completion',status:'planned',case_source:{kind:'file',ref:path.relative(ROOT,f.file('bound.json')),revision:'sha256:'+sha256File(f.file('bound.json'))},selection:{mode:'all'},environment_ref:'test-210',actors:{primary:{account_profile:'anonymous'}},execution_policy:{allowed:[],forbidden:[]},data_refs:[]});flow.recordArtifact(f.workflow,'task',task.file);const run=require('../tools/run-state').createRun({taskFile:task.file});flow.recordArtifact(f.workflow,'run',run.file);assert.equal((await flow.preflightWorkflow(f.workflow)).status,'EXECUTION_READY');const dispatch=fail?flow.reserveDispatch(f.workflow,'fixture'):null;
if(dispatch){
  const packet=readDocument(dispatch.packet);
  assert.equal(packet.knowledge_context.stage,'execute');
  assert.equal(packet.reviewed_conclusions.rules[0].id,'H');
  assert.equal(packet.reviewed_conclusions.sources.bound.sha256,state.artifacts.bound.sha256);
  assert.throws(()=>flow.reserveDispatch(f.workflow,'fixture'),/DISPATCH_ALREADY_PENDING/);
  await assert.rejects(flow.executeWorkflow(f.workflow,'stale'),/DISPATCH_MISMATCH/);
}
let after=await flow.executeWorkflow(f.workflow,dispatch?.dispatch_id);
if(dispatch){
  after=flow.reconcileDispatch(f.workflow,dispatch.dispatch_id);
  assert.equal(readDocument(after.dispatch_receipt).attempts[0].outcome,'FAIL');
}
assert.equal(after.stage,'diagnose');assert.deepEqual(after.skills,[{path:'skills/test-run-diagnosis/SKILL.md'}]);const actual=readDocument(run.file);assert.equal(actual.status,'completed');assert.ok(readDocument(f.workflow).execution.result.file);writeDocument(f.file('diagnosis.json'),{run_id:actual.run_id,run_revision:sha256File(run.file),reviewer:'tester',findings:[{case_id:f.c.case_id,test_goal:'Check literal heading',expected:'Project',actual:'Read actual run result',failure_layer:'observation',cause_status:'confirmed',reason:'Local live browser evidence',evidence:[f.ref(run.file)]}],limitations:[]});flow.recordArtifact(f.workflow,'diagnosis',f.file('diagnosis.json'));const current=readDocument(f.workflow);writeDocument(f.file('feedback.json'),{operation:'experience_feedback',reviewer:'tester',reason:'No experience used in local fixture',run_id:actual.run_id,run_revision:sha256File(run.file),knowledge_revision:current.artifacts.knowledge.sha256,items:[]});const result=flow.recordArtifact(f.workflow,'feedback',f.file('feedback.json'));assert.equal(result.status,'CLOSEOUT_REQUIRED');assert.equal(result.stage,'closeout');assert.deepEqual(result.skills,[]);assert.match(result.commands[0].argv.join(' '),/closeout/);assert.equal(readDocument(run.file).results[f.c.case_id].attempts.length,1);assert.equal(actual.results[f.c.case_id].attempts.at(-1).outcome,fail?'FAIL':'PASS');
const env={DINGTALK_REPORT_GROUP_ID:'fixture-group',DINGTALK_CLI_PROFILE:'fixture-profile'},saved=readDocument(f.workflow);saved.delivery_policy=require('../tools/workflow-completion').deliveryPolicy(env);writeDocument(f.workflow,saved);let ready=false,sends=0;const runDws=async args=>{if(args[1]==='+messages-send'){sends++;return{openTaskId:'task-'+sends};}return ready?{openMessageId:'message',openConversationId:'fixture-group'}:{openTaskId:'task-1'};};
const pending=await flow.closeoutWorkflow(f.workflow,{env,runDws});assert.equal(pending.status,'DELIVERY_PENDING');assert.equal(sends,1);assert.equal(flow.nextStep(f.workflow).stage,'closeout');ready=true;const done=await flow.closeoutWorkflow(f.workflow,{env,runDws});assert.equal(done.status,'COMPLETE');assert.equal(done.delivery_status,'delivered');assert.equal(sends,2);assert.equal(readDocument(run.file).results[f.c.case_id].attempts.length,1);
}});
test('cases-only cannot complete without review; corrected unchanged cases complete once',async t=>{
  const f=setup(t,false,{'cases-only':true});
  assert.equal(f.step.status,'ANALYST_ACTION_REQUIRED');
  assert.equal(f.step.stage,'design');
  assert.equal(f.step.requires_agent,true);
  assert.equal(f.step.cases_file,f.file('cases.json'));
  const reviewed=readDocument(f.step.cases_file);
  const {summary}=require('./helpers/generation-review')(reviewed);
  writeDocument(f.file('reviewed.json'),reviewed);
  const complete=flow.recordArtifact(f.workflow,'cases',f.file('reviewed.json'));
  assert.equal(complete.status,'CASES_COMPLETE');
  assert.equal(flow.nextStep(f.workflow).status,'CASES_COMPLETE');
  assert.deepEqual(complete.commands,[]);
  assert.equal(complete.review_summary,summary);
  assert.equal(complete.requires_agent,false);
  assert.equal(complete.cases_file,f.file('reviewed.json'));
  assert.throws(()=>flow.recordArtifact(f.workflow,'bound',f.file('cases.json')),/CASES_ONLY_WORKFLOW/);
  await assert.rejects(flow.executeWorkflow(f.workflow),/WORKFLOW_NOT_READY/);
});
for(const scenario of ['summary only','missing coverage','no reviewed cases','changed design','missing revision','invalid reference']) {
  test('cases-only rejects '+scenario,t=>{
    const f=setup(t,false,{'cases-only':true}),source=readDocument(f.file('cases.json')),c=source.cases[0];
    const review=require('./helpers/generation-review')(source);
    if(scenario==='summary only') source.metadata.generation_review={version:2,summary:'OK'};
    if(scenario==='missing coverage') review.items=[];
    if(scenario==='invalid reference') review.items[0].case_ids=['ghost'];
    if(scenario==='no reviewed cases') c.metadata.design_status='needs-confirmation';
    if(scenario==='missing revision') delete review.reviewed_revision;
    if(scenario==='changed design') {
      c.test_design.steps[0].expected='changed expected';
      c.metadata.design_revision=require('../tools/requirement-understanding').caseDesignRevision(c);
    } else if(scenario!=='missing revision') review.reviewed_revision=require('../tools/generation-review').auditGenerationReview(source,source.cases).current_revision;
    writeDocument(f.file('edited.json'),source);
    const step=flow.recordArtifact(f.workflow,'cases',f.file('edited.json'));
    assert.equal(step.status,'ANALYST_ACTION_REQUIRED');assert.equal(step.stage,'design');assert.equal(step.requires_agent,true);
  });
}
test('execution workflow cannot bind or register a binding before review',t=>{
  const f=setup(t,false,{draft:true});
  assert.throws(()=>flow.recordArtifact(f.workflow,'bound',f.file('cases.json')),/GENERATION_REVIEW_REQUIRED/);
  assert.equal(f.step.stage,'design');assert.ok(!f.step.planning.recordable_stages.includes('bound'));
});
test('pending business questions and justified exclusions preserve independent reviewed work',t=>{
  const f=setup(t,false,{'cases-only':true}), source=readDocument(f.file('cases.json'));
  const review=require('./helpers/generation-review')(source);
  review.items.push({...review.items[0],id:'extension',status:'pending',case_ids:[],reason:'Unconfirmed extension',pending_kind:'confirmation'});
  review.items.push({...review.items[0],id:'excluded',status:'not-applicable',case_ids:[],reason:'No numeric input on this page'});
  review.reviewed_revision=require('../tools/generation-review').auditGenerationReview(source,source.cases).current_revision;
  writeDocument(f.file('partial.json'),source);
  const step=flow.recordArtifact(f.workflow,'cases',f.file('partial.json'));
  assert.equal(step.generation_review.status,'gaps-found');assert.equal(step.status,'CASES_COMPLETE');
  assert.deepEqual(step.eligible_case_ids,[f.c.case_id]);assert.equal(step.requires_agent,false);
});
test('workflow validates binding IDs without requiring a separate review receipt',t=>{
  const f=setup(t),state=readDocument(f.workflow);
  const wrong=readDocument(f.file('bound.json'));
  wrong.metadata.binding_review.bound_case_ids.push('NOT-REVIEWED');
  writeDocument(f.file('wrong.json'),wrong);
  assert.throws(()=>flow.recordArtifact(f.workflow,'bound',f.file('wrong.json')),/EXECUTABLE_BOUND_CASE_REQUIRED/);
  delete state.cases_only;
  delete state.artifacts.bound;
  writeDocument(f.workflow,state);
  assert.equal(flow.nextStep(f.workflow).stage,'bind');
  assert.equal(flow.recordArtifact(f.workflow,'bound',f.file('bound.json')).stage,'preparation');
});
test('stage preparation is reviewed before adoption and rejects modified drafts',async t=>{
  const f=setup(t),agent=require('../tools/execution-agent'),stage=require('../tools/stage-agent');
  flow.reviseContext(f.workflow,{reason:'核对现有场景',evidence_refs:['doc:1'],scenarios:[
    {id:'observed',module:'dashboard',basis:'inferred',evidence_refs:['doc:1']}
  ]});
  const revised=flow.nextStep(f.workflow);
  assert.equal(revised.stage,'preparation');
  const resumed=revised.knowledge_context;
  assert.equal(resumed.mode,'structured');
  t.mock.method(agent,'config',()=>({data_preparation:'fixture',execution:'local'}));
  const missing=await stage.dispatch(f.workflow,'data_preparation',null,async()=>({}));
  assert.equal(missing.code,'STAGE_DRAFT_MISSING');
  const result=await stage.dispatch(f.workflow,'data_preparation',null,async(file,{stage})=>{
    const packet=readDocument(path.join(stage.dir,'task.json'));
    assert.equal(packet.knowledge_context.stage,'preparation');
    assert.deepEqual(packet.knowledge_context,resumed);
    assert.match(stage.prompt,/reviewed_conclusions/);
    const review=packet.reviewed_conclusions;
    assert.equal(review.rules[0].expected,'Project heading');
    assert.equal(review.rules[0].reason,'Literal requirement');
    assert.equal(review.sources.rules.sha256,sha256File(f.file('rules.json')));
    assert.equal(review.scope.reason,'Single local heading');
    assert.equal(review.experience.reason,'Empty local fixture scope');
    assert.deepEqual(review.knowledge_application.map(k=>k.kind),['business','method']);
    assert.doesNotMatch(JSON.stringify(review),/Project page must display Project/);
    writeDocument(packet.output,{bound_revision:packet.bound.sha256,reviewer:'tester',reason:'Local fixture',cases:[{case_id:f.c.case_id,checks:['session','data','controls','initial-state'].map(id=>({id,status:'not-applicable',reason:'Local read-only fixture'}))}]});
    return {provider:'fixture'};
  });
  assert.equal(result.status,'REVIEW_REQUIRED');
  assert.equal(flow.nextStep(f.workflow).stage,'preparation');
  const original=fs.readFileSync(result.artifact);
  fs.appendFileSync(result.artifact,' ');
  assert.throws(()=>flow.recordArtifact(f.workflow,result.target,result.artifact,result),/STALE_STAGE_RECEIPT/);
  fs.writeFileSync(result.artifact,original);
  assert.equal(flow.recordArtifact(f.workflow,result.target,result.artifact,result).stage,'task');
  assert.throws(()=>flow.recordArtifact(f.workflow,result.target,result.artifact,result),/STALE_STAGE_RECEIPT/);
});
test('stage routing combines same provider and skips successful diagnoses',()=>{
  const {guidance}=require('../tools/stage-agent');
  const route=(stage,config,outcome)=>guidance(stage,'ANALYST_ACTION_REQUIRED','workflow.json',{execution_outcome:outcome},config).stage_agents;
  assert.equal(route('bind',{page_observation:'a',case_binding:'a'}).length,1);
  assert.equal(route('bind',{page_observation:'a',case_binding:'b'}).length,2);
  assert.equal(route('diagnose',{failure_analysis:'a'},'PASS').length,0);
  assert.equal(route('diagnose',{failure_analysis:'a'},'FAIL')[0].provider,'a');
});
