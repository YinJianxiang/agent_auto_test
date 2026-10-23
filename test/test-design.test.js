'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),path=require('node:path'),fs=require('node:fs'),{randomUUID}=require('node:crypto');
const api=require('../tools/test-design');
const {ROOT,writeDocument,readDocument,sha256File,hashDefinition}=require('../tools/common');
function fixture(){
 const c={case_id:'DESIGN',title:'Literal heading check',steps:['Open local page','Compare heading'],expected:'Heading is Project',
 actions:[{action:'goto',url:'data:text/html,<h1>Project</h1>'},{action:'expect-text',selector:'h1',text:'Project',screenshot:true}],
 test_design:{version:1,prerequisites:[],review:{reviewer:'fixture',reason:'Independent local literal'},steps:[{
 step_id:'HEADING',purpose:'Verify heading content',requires:[],input:null,operation:{target:'Project heading',description:'Navigate to fixture and inspect heading',allowed_actions:['goto','expect-text']},
 completion:'Heading visible',expected:'Heading is Project',rule_ids:[],verification:'Compare h1 text against independent Project literal',evidence:['screenshot'],on_precondition_failure:'stop'}]},
 metadata:{test_design_required:true,step_bindings:[{step_id:'HEADING',target:'Project heading',action_indices:[0,1],assertion_indices:[1],review:{reviewer:'fixture',reason:'Observed fixture heading'}}]}};
 return c;
}
test('design separates explicit input, prerequisites, completion, independent expectation and rule coverage',()=>{
 const c=fixture();assert.deepEqual(api.designIssues(c),[]);assert.equal(api.readiness(c).design,'ready');
 c.test_design.steps[0].expected='正常';assert.match(api.designIssues(c).join(),/INCOMPLETE/);
 c.test_design.steps[0].expected='Heading is Project';delete c.test_design.steps[0].input;assert.match(api.designIssues(c).join(),/INCOMPLETE/);
 c.test_design.steps[0].input=null;c.test_design.prerequisites=[{id:'account',description:'Authorized account required',status:'missing'}];assert.match(api.designIssues(c).join(),/PREREQUISITE_NOT_READY/);
 c.test_design.prerequisites=[];c.metadata.rule_ids=['R'];assert.match(api.designIssues(c).join(),/RULE_COVERAGE/);
});
test('unmapped, reordered, duplicate, unreviewed or out-of-design actions cannot bind',()=>{
 const c=fixture();assert.deepEqual(api.bindingIssues(c),[]);
 c.actions.push({action:'click',selector:'#submit'});assert.match(api.bindingIssues(c).join(),/UNPLANNED/);
 c.metadata.step_bindings[0].action_indices.push(2);assert.match(api.bindingIssues(c).join(),/OUTSIDE_STEP_DESIGN/);
 c.actions.pop();c.metadata.step_bindings[0].action_indices=[1,0];assert.match(api.bindingIssues(c).join(),/MAPPING_INVALID/);
 c.metadata.step_bindings[0].action_indices=[0,0,1];assert.match(api.bindingIssues(c).join(),/MAPPING_INVALID/);
 c.metadata.step_bindings[0].action_indices=[0,1];c.metadata.step_bindings[0].assertion_indices=[];assert.match(api.bindingIssues(c).join(),/ASSERTION_REQUIRED/);
});
test('rule assertions must map to the step that declares the rule',()=>{
 const c=fixture();c.metadata.rule_ids=['R'];c.test_design.steps[0].rule_ids=['R'];
 assert.match(api.bindingIssues(c).join(),/RULE_ASSERTION_UNMAPPED/);
 c.metadata.verification={bindings:[{rule_id:'R',assertion_indices:[1]}]};assert.deepEqual(api.bindingIssues(c),[]);
});
test('editing structured design invalidates both design review revision and actual case proof',()=>{
 const c=fixture(),revision=require('../tools/requirement-understanding').caseDesignRevision(c),actual=require('../tools/business-verification').caseRevision(c);
 c.test_design.steps[0].operation.target='Different entity';assert.notEqual(require('../tools/requirement-understanding').caseDesignRevision(c),revision);
 assert.notEqual(require('../tools/business-verification').caseRevision(c),actual);
});
test('missing execution or mismatched action revision never becomes a passed design step',()=>{
 const c=fixture();assert.equal(api.stepResults(c,null)[0].status,'not-verified');
 const attempt={actual:{case_revision:require('../tools/business-verification').caseRevision(c),action_results:c.actions.map((a,index)=>({index,execution_status:'passed',action_revision:hashDefinition(a)}))}};
 assert.equal(api.stepResults(c,attempt)[0].status,'passed');attempt.actual.action_results[1].action_revision='stale';assert.equal(api.stepResults(c,attempt)[0].status,'not-verified');
});
test('actual browser stores step-level execution and report preserves failure and not-run steps',async()=>{
 const id=randomUUID(),dir=path.join(ROOT,'.test-workbench/test-design-browser',id);fs.mkdirSync(dir,{recursive:true});
 for(const failing of [false,true]){
  const c=fixture();if(failing)c.actions[1].text='Wrong';
  c.test_design.steps.push({...structuredClone(c.test_design.steps[0]),step_id:'AFTER',purpose:'Verify following heading'});
  c.actions.push({action:'expect-text',selector:'h1',text:'Project'});
  c.metadata.step_bindings.push({step_id:'AFTER',target:'Project heading',action_indices:[2],assertion_indices:[2],review:{reviewer:'fixture',reason:'Following heading assertion'}});
  const file=path.join(dir,`${failing}.json`);writeDocument(file,{cases:[c]});
  const task=require('../tools/test-task-state').createTestTask({schema_version:1,test_task_id:`DESIGN-${id}-${failing}`,title:c.title,status:'planned',
   case_source:{kind:'file',ref:path.relative(ROOT,file),revision:'sha256:'+sha256File(file)},selection:{mode:'all'},environment_ref:'test-210',actors:{primary:{account_profile:'anonymous'}},execution_policy:{allowed:[],forbidden:[]},data_refs:[]});
  const run=require('../tools/run-state').createRun({taskFile:task.file});
  await require('../tools/playwright-runner').executeRun({runFile:run.file});
  const attempt=readDocument(run.file).results.DESIGN.attempts.at(-1);
  assert.equal(attempt.outcome,failing?'FAIL':'PASS');
  assert.deepEqual(attempt.actual.design_steps.map(s=>s.status),failing?['failed','not-verified']:['passed','passed']);
  const report=require('../tools/run-report').writeRunReport(run.file),text=fs.readFileSync(report,'utf8');assert.match(text,/HEADING/);assert.match(text,/AFTER/);
  if(failing)assert.match(text,/not-verified/);
 }
});
