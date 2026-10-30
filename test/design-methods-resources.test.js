'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),{randomUUID}=require('node:crypto');
const {ROOT,writeDocument,readDocument,sha256File}=require('../tools/common');
const {methods,methodIssues}=require('../tools/design-methods');
const {definition,resourceIssues,verifyResources}=require('../tools/design-resources');
function strategy(components=['dashboard']) {return {type:components.length>1?'mixed':components[0],reason:'Reviewed fixture scope',components,
 checks:components.flatMap(type=>Object.keys(methods[type]).map(id=>({id:type+'/'+id,status:'covered',reason:'Fixture step covers declared check',step_ids:['S']})))};}
function fixture(t){
 const dir=path.join(ROOT,'.test-workbench/design-resources-tests',randomUUID());fs.mkdirSync(dir,{recursive:true});
 t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 const c={case_id:'RESOURCE',title:'Resource gate fixture',steps:['Open fixture','Compare literal heading'],expected:'Heading is Project',actions:[{action:'goto',url:'data:text/html,<h1>Project</h1>'},{action:'expect-text',selector:'h1',text:'Project'}],
 test_design:{version:2,strategy:strategy(),prerequisites:[],review:{reviewer:'fixture',reason:'Synthetic test'},resources:[],resource_review:{reviewer:'fixture',reason:'Two local synthetic resources'},steps:[{
 step_id:'S',resource_ids:['account'],purpose:'Check heading',requires:[],input:null,operation:{target:'heading',description:'Open fixture and compare literal',allowed_actions:['goto','expect-text']},
 completion:'Heading visible',expected:'Project heading',verification:'Independent literal match',rule_ids:[],evidence:['screenshot'],on_precondition_failure:'stop'}]},
 metadata:{test_design_required:true,step_bindings:[{step_id:'S',target:'heading',action_indices:[0,1],assertion_indices:[1],review:{reviewer:'fixture',reason:'Literal fixture'}}]}};
 const observed=path.join(dir,'observed.json');writeDocument(observed,{strategy:'synthetic',linked:true});
 for(const id of ['strategy','account'])c.test_design.resources.push({id,description:'Synthetic '+id,preparation:'Read synthetic observation',status:'ready',depends_on:id==='account'?['strategy']:[],
 relationships:id==='account'?[{resource_id:'strategy',condition_id:'ready',description:'Account links to strategy'}]:[],conditions:[{id:'ready',description:'Synthetic resource is ready',expected:true}],cleanup:{mode:'not-required',reason:'Read-only fixture'}});
 function proofs(env='test-210'){
  for(const r of c.test_design.resources){const file=path.join(dir,r.id+'.json');writeDocument(file,{operation:'test_resource_verification',resource_id:r.id,status:'ready',definition_revision:definition(r),
   dependency_revisions:Object.fromEntries(r.depends_on.map(id=>[id,definition(c.test_design.resources.find(x=>x.id===id))])),environment_ref:env,reviewer:'fixture',checked_at:new Date(Date.now()-1000).toISOString(),valid_until:new Date(Date.now()+60000).toISOString(),
   source_evidence:[{file:observed,sha256:sha256File(observed)}],checks:r.conditions.map(c=>({condition_id:c.id,expected:c.expected,actual:c.expected,passed:true}))});r.verification={file,sha256:sha256File(file)};}
 }
 proofs();return {c,dir,proofs,observed};
}
test('specialist and mixed methods require complete, unique checks tied to steps',()=>{
 const c={test_design:{strategy:strategy(['workflow','batch-create']),steps:[{step_id:'S'}]}};assert.deepEqual(methodIssues(c),[]);
 c.test_design.strategy.checks.pop();assert.match(methodIssues(c).join(),/COVERAGE/);
 c.test_design.strategy=strategy();c.test_design.strategy.checks[0].step_ids=['invented'];assert.match(methodIssues(c).join(),/UNRESOLVED/);
 c.test_design.strategy=strategy();c.test_design.strategy.checks[0]={...c.test_design.strategy.checks[0],status:'not-applicable',step_ids:[],reason:'No metric in this scope'};assert.deepEqual(methodIssues(c),[]);
});
test('resource chain rejects missing dependencies, cycles, missing relationships and missing readiness',t=>{
 const {c}=fixture(t),d=c.test_design;assert.deepEqual(resourceIssues(d),[]);
 d.resources.reverse();assert.match(resourceIssues(d).join(),/DEPENDENCY_ORDER/);d.resources.reverse();
 d.resources[0].depends_on=['account'];assert.match(resourceIssues(d).join(),/DEPENDENCY_ORDER/);d.resources[0].depends_on=[];
 d.resources[1].relationships=[];assert.match(resourceIssues(d).join(),/RELATIONSHIP/);
 d.resources[0].status='missing';assert.match(resourceIssues(d).join(),/INCOMPLETE/);
});
test('local proof verifies all conditions, environment, expiry, exact definitions and source hashes',t=>{
 const {c,observed,proofs}=fixture(t);assert.equal(verifyResources(c,{environmentRef:'test-210'}).status,'ready');
 assert.throws(()=>verifyResources(c,{environmentRef:'other'}),/RESOURCE_PRECONDITION/);
 assert.throws(()=>verifyResources(c,{now:Date.now()+120000}),/RESOURCE_PRECONDITION/);
 c.test_design.resources[0].description='Changed strategy';assert.throws(()=>verifyResources(c),/RESOURCE_PRECONDITION/);
 // Refresh only upstream proof: dependent proof must still be invalidated.
 const dependent={...c.test_design.resources[1].verification},saved=fs.readFileSync(dependent.file);proofs();fs.writeFileSync(dependent.file,saved);c.test_design.resources[1].verification=dependent;
 assert.throws(()=>verifyResources(c),/RESOURCE_PRECONDITION/);
 proofs();fs.writeFileSync(observed,'{}');assert.throws(()=>verifyResources(c),/RESOURCE_PRECONDITION/);
});
test('self-declared ready without observation and false actual conditions are rejected',t=>{
 const {c,proofs}=fixture(t),r=c.test_design.resources[0];
 for(const mutate of [p=>{p.source_evidence=[];},p=>{p.checks[0].actual=false;},p=>{p.resource_id='other';}]){
  proofs();const p=readDocument(r.verification.file);mutate(p);writeDocument(r.verification.file,p);r.verification.sha256=sha256File(r.verification.file);
  assert.throws(()=>verifyResources(c),/RESOURCE_PRECONDITION/);
 }
});

test('black-box business data resources need preparation evidence but no internal read proof',t=>{
 const {c,proofs}=fixture(t),r=c.test_design.resources[1];r.kind='business-test-data';
 assert.match(resourceIssues(c.test_design).join(),/BUSINESS_DATA_QUALITY/);
 const keys=['baseline','account','identity','identifiers','isolation'];
 r.conditions=keys.map(id=>({id,description:'Observed '+id,expected:true}));
 r.relationships[0].condition_id='account';
 r.data_quality={mode:'business-like',media_objects:'simulated',validation_layer:'platform-records',checks:Object.fromEntries(keys.map(k=>[k,k]))};
 proofs();assert.deepEqual(resourceIssues(c.test_design),[]);
 assert.equal(verifyResources(c).status,'ready');
 const p=readDocument(r.verification.file);p.checks.find(x=>x.condition_id==='account').actual=false;
 writeDocument(r.verification.file,p);r.verification.sha256=sha256File(r.verification.file);
 assert.throws(()=>verifyResources(c),/RESOURCE_PRECONDITION/);
 r.data_quality.validation_layer='media';assert.match(resourceIssues(c.test_design).join(),/BUSINESS_DATA_QUALITY/);
});
test('actual runner blocks wrong environment before actions and records verified resources on success',async t=>{
 const {c,dir,proofs}=fixture(t),source=path.join(dir,'cases.json');
 async function run(env){proofs(env);writeDocument(source,{cases:[c]});const task=require('../tools/test-task-state').createTestTask({schema_version:1,test_task_id:'RESOURCE-'+randomUUID(),title:'Resource gate',status:'planned',case_source:{kind:'file',ref:path.relative(ROOT,source),revision:'sha256:'+sha256File(source)},selection:{mode:'all'},environment_ref:'test-210',actors:{primary:{account_profile:'anonymous'}},execution_policy:{allowed:[],forbidden:[]},data_refs:[]});return require('../tools/run-state').createRun({taskFile:task.file});}
 const bad=await run('other');const preview=await require('../tools/playwright-runner').executeRun({runFile:bad.file,dryRun:true});
 assert.match(JSON.stringify(preview),/RESOURCE_PRECONDITION/);
 await assert.rejects(require('../tools/playwright-runner').executeRun({runFile:bad.file}),/RESOURCE_PRECONDITION/);
 assert.equal(Object.keys(readDocument(bad.file).results||{}).length,0);
 const business=c.test_design.resources[1],keys=['baseline','account','identity','identifiers','isolation'];
 business.kind='business-test-data';business.data_quality={mode:'business-like',media_objects:'simulated',validation_layer:'platform-records',checks:Object.fromEntries(keys.map(k=>[k,k]))};
 business.conditions.push(...keys.map(id=>({id,description:'Prepared '+id,expected:true})));
 const good=await run('test-210');await require('../tools/playwright-runner').executeRun({runFile:good.file});
 const attempt=readDocument(good.file).results.RESOURCE.attempts.at(-1);assert.equal(attempt.outcome,'PASS');assert.equal(attempt.actual.design_resources.resources.length,2);assert.equal(attempt.actual.design_steps[0].status,'passed');
});
