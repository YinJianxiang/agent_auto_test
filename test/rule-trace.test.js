'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {pin,evaluate,generationReview,executionReview}=require('../tools/rule-trace');
const {sha256File}=require('../tools/common');
function fixture(fn){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'rule-trace-'));
 const save=(name,value)=>{const file=path.join(dir,name);fs.writeFileSync(file,JSON.stringify(value));return file;};
 try{
  const baseline=save('rules.json',{cases:[{case_id:'R1',title:'rule'},{case_id:'R2',title:'unmapped'}]});
  const cases=save('cases.json',{cases:[{case_id:'C1',actions:[{action:'expect-text',text:'expected'}]}]});
  const run=save('run.json',{case_source_revision:'sha256:'+sha256File(cases),status:'completed',summary:{all_finished:true,cleanup_status:'cleaned'},results:{C1:{attempts:[{outcome:'PASS',evidence_mode:'live',actual:{action_results:[{index:0,action:'expect-text'}]}}]}}});
  const manifest={baseline,revisions:[baseline,cases,run].map(pin),rules:[{rule_id:'R1',links:[{cases,run,case_id:'C1',assertions:[0]}]}]};
  fn({manifest,save,baseline,cases,run});
 }finally{fs.rmSync(dir,{recursive:true,force:true});}
}
test('trace separates live samples from unmapped rules and invalidates changed files',()=>fixture(({manifest,baseline})=>{
 const r=evaluate(manifest);assert.equal(r.rules[0].links[0].result,'sample-pass');assert.deepEqual(r.rules[1].links,[]);assert.equal(r.coverage,null);
 fs.appendFileSync(baseline,' ');assert.equal(evaluate(manifest).status,'needs-review');assert.deepEqual(evaluate(manifest).rules,[]);
}));
test('trace rejects wrong action references and missing execution evidence',()=>fixture(({manifest,run})=>{
 manifest.rules[0].links[0].assertions=[9];assert.throws(()=>evaluate(manifest),/INVALID_ASSERTION_INDEX/);
 manifest.rules[0].links[0].assertions=[0];const r=JSON.parse(fs.readFileSync(run));r.results.C1.attempts[0].actual.action_results=[];fs.writeFileSync(run,JSON.stringify(r));manifest.revisions=manifest.revisions.map(ref=>pin(ref.file));
 assert.equal(evaluate(manifest).rules[0].links[0].result,'needs-evidence');
}));
test('new generations never inherit historical passing decisions',()=>fixture(({manifest,save})=>{
 const file=save('manifest.json',manifest);const r=generationReview(file);assert.equal(r.status,'needs-review');assert.equal(r.previous_status,'evaluated');
}));
test('execution review rejects stale and broken traces but keeps absent configuration explicit',()=>fixture(({manifest,save,baseline})=>{
 const file=save('manifest.json',manifest);
 const metadata={rule_trace:{manifest:file,status:'needs-review'}};
 assert.equal(executionReview(metadata).status,'needs-review');
 assert.equal(executionReview(metadata).blocked,false);
 fs.appendFileSync(baseline,' ');
 assert.equal(executionReview(metadata).blocked,true);
 assert.equal(executionReview(metadata).status,'stale');
 fs.writeFileSync(file,'broken');
 assert.equal(executionReview(metadata).status,'invalid');
 assert.equal(executionReview({}).status,'not-evaluated');
}));
test('runner refuses invalid trace before attempts or fixture setup and dry run exposes reason',async()=>{
 const {ROOT,writeDocument,readDocument}=require('../tools/common');
 const {createTestTask}=require('../tools/test-task-state');
 const {createRun}=require('../tools/run-state');
 const {executeRun}=require('../tools/playwright-runner');
 const key=require('node:crypto').randomUUID();
 const file=path.join(ROOT,'.test-workbench','trace-tests',key,'cases.json');
 writeDocument(file,{metadata:{rule_trace:{manifest:path.join(ROOT,'.test-workbench',key,'missing.json')}},cases:[{case_id:'C',title:'local',expected:'visible',actions:[{action:'expect-visible',selector:'body'}]}]});
 const task=createTestTask({schema_version:1,test_task_id:'TRACE-'+key,title:'trace guard',status:'planned',
 case_source:{kind:'file',ref:path.relative(ROOT,file),revision:'sha256:'+sha256File(file)},selection:{mode:'all'},environment_ref:'test-210',actors:{primary:{account_profile:'anonymous'}},execution_policy:{allowed:[],forbidden:[]},data_refs:[]});
 const run=createRun({taskFile:task.file});
 await assert.rejects(executeRun({runFile:run.file}),/RULE_TRACE_REVIEW_REQUIRED/);
 const state=readDocument(run.file);
 assert.equal(Object.keys(state.results || {}).length,0);
 assert.equal(state.data_fixtures,undefined);
 const preview=await executeRun({runFile:run.file,dryRun:true});
 assert.equal(preview.business_review.blocked,true);
});
