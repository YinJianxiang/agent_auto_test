'use strict';
const test=require('node:test'), assert=require('node:assert/strict');
const os=require('node:os'),fs=require('node:fs'),path=require('node:path');
const {planCase,matchSample,bindSampleDate,verifySampleDate,bindingHints}=require('../tools/check-planner');
const {sha256File}=require('../tools/common');
function setup(t) {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'checks-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  function save(name,data){
    const file=path.join(dir,name+'.json');
    fs.writeFileSync(file,JSON.stringify(data));
    return {file,sha256:sha256File(file)};
  }
  const scope={environment_ref:'qa',account_profile:'p'};
  const sample={...scope,id:'a',date:'2026-12-14',attributes:{object_id:'A'},object_id:'A',
    checked_at:new Date(Date.now()-5000),valid_until:new Date(Date.now()+60000),evidence:save('proof',{id:'A'})};
  const context={...scope,samples:[sample]};
  const resource={id:'rows',status:'pending',match:{object_id:'A'}};
  const checks=['page','submit','verify'].map((id,i)=>({id,requires:i===0?['rows']:[],step_indices:[i],depends_on:i===2?['submit']:[]}));
  const c={case_id:'C',metadata:{design_status:'reviewed',first_generation_review:{resources:[resource,{id:'price',status:'pending'}],checks}},
    test_design:{steps:[{requires:['rows']},{requires:['price']},{requires:[]}]}};
  return {c,sample,resource,context,save};
}
test('independent page retains fixture date, blocked write blocks dependent checks only',t=>{
  const {c,context}=setup(t);
  const plan=planCase(c,context);
  assert.deepEqual(plan.independent,['page']);
  assert.deepEqual(plan.deferred,['submit','verify']);
  assert.deepEqual(plan.review_draft.original_step_indices,[0]);
  assert.deepEqual(plan.review_draft.deferred_checks.map(x=>x.id),['submit','verify']);
  assert.equal(plan.review_draft.actions,undefined);
  assert.equal(plan.points[0].query_date,'2026-12-14');
  assert.deepEqual(plan.points[2].blockers,['dependency:submit']);
  assert.equal(c.metadata.first_generation_review.resources[0].status,'pending');
});
test('ambiguous, stale, wrong profile, environment, date or object never match',t=>{
  const {resource,context,sample}=setup(t);
  for(const override of [{environment_ref:'prod'},{account_profile:'x'},{date:'2026-12-15'},{samples:[sample,sample]}])
    assert(!matchSample(resource,{...context,...override},Date.now()).sample_id);
  for(const override of [{attributes:{object_id:'B'}},{date:'2026-02-30'},{valid_until:new Date(0)}])
    assert(!matchSample(resource,{...context,samples:[{...sample,...override}]},Date.now()).sample_id);
  fs.appendFileSync(sample.evidence.file,' ');
  assert.equal(matchSample(resource,context,Date.now()).reason,'stale-evidence');
});
test('reuse requires verified state for exact predecessor and object',t=>{
  const {resource,context,sample}=setup(t);
  resource.from_case='prior';
  sample.from_case='prior';
  assert(!matchSample(resource,context,Date.now()).sample_id);
  sample.verified_state=true;
  assert.equal(matchSample(resource,context,Date.now()).sample_id,'a');
  sample.from_case='other';
  assert(!matchSample(resource,context,Date.now()).sample_id);
});
test('date is pinned for fill and readback, verified again before execution',t=>{
  const {c,context,save}=setup(t),inventory=save('samples',context);
  const actions=[{action:'fill',value:'{{sample_date}}'}];
  assert.throws(()=>bindSampleDate(c,{actions,sample_check:'page'},inventory),/ASSERTION_REQUIRED/);
  actions.push({action:'expect-value',value:'{{sample_date}}'});
  c.metadata.sample_date_binding=bindSampleDate(c,{actions,sample_check:'page'},inventory);
  c.actions=actions;
  assert.deepEqual(actions.map(a=>a.value),['2026-12-14','2026-12-14']);
  const task={environment_ref:'qa',actors:{primary:{account_profile:'p'}}};
  verifySampleDate(c,task);
  assert.throws(()=>verifySampleDate(c,{...task,environment_ref:'prod'}),/CONTEXT_MISMATCH/);
  fs.appendFileSync(inventory.file,' ');
  assert.throws(()=>verifySampleDate(c,task),/REVISION_REQUIRED/);
});
test('diagnostic uses latest attempt, one-based step and never replays',()=>{
  const a={outcome:'ERROR',actual:{failed_step:2,failed_action:'click',message:'locator.click: Timeout 30000ms exceeded'}};
  const hints=bindingHints({results:{bad:{attempts:[a]},fixed:{attempts:[a,{outcome:'PASS'}]}}});
  assert.equal(hints.length,1);
  assert.equal(hints[0].step,3);
  assert.match(hints[0].hint,/角色/);
  const source={cases:[{case_id:'bad',actions:[{},{},{action:'click',selector:'button:visible:text-is("确认")'}]}]};
  const [hint]=bindingHints({results:{bad:{attempts:[a]}}},source);
  assert.deepEqual(hint.selector_candidate,{role:'button',name:'确认',exact:true});
  const interrupted={outcome:'ERROR',actual:{failed_step:2,message:'EXECUTOR_PROCESS_ENDED_WITHOUT_RESULT'}};
  const [unknown]=bindingHints({results:{bad:{attempts:[interrupted]}}},source);
  assert.equal(unknown.selector_candidate,undefined);
  assert.match(unknown.hint,/执行器进程/);
  assert.equal(source.cases[0].actions[2].selector,'button:visible:text-is("确认")');
});
