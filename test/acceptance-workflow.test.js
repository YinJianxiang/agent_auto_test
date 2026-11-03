'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {ROOT,writeDocument,readDocument,sha256File}=require('../tools/common');
const flow=require('../tools/acceptance-workflow');
function fixture(t){
  const dir=fs.mkdtempSync(path.join(ROOT,'.test-workbench/acceptance-test-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const file=path.join(dir,'flow.json'),source=path.join(dir,'cases.json');
  writeDocument(source,{cases:[{case_id:'CORE',title:'核心流程',steps:['保存'],expected:'保存成功',actions:[]},{case_id:'OTHER',title:'全量边界',steps:['校验'],expected:'正确校验',actions:[]}]});
  const candidates=[{id:'111230000000001',workspace_id:'123',name:'测试需求'}];
  const tapd=async()=>({complete:true,candidates});
  async function init(){await flow.init(file,'https://www.tapd.cn/123/prong/stories/view/111230000000001',{tapd});}
  const task=id=>({test_task_id:id,selection:{mode:'ids',case_ids:id==='smoke'?['CORE']:['CORE','OTHER']}});
  for(const stage of ['smoke','full']){
    const taskFile=path.join(dir,stage+'-task.json'),run=path.join(dir,stage+'-run.json');writeDocument(taskFile,task(stage));writeDocument(run,{test_task_id:stage,status:'planned',results:{}});
    writeDocument(path.join(dir,stage+'.json'),{requirement_url:'https://www.tapd.cn/123/prong/stories/view/111230000000001',artifacts:{bound:{file:source},task:{file:taskFile},run:{file:run}}});
  }
  const plan=path.join(dir,'plan.json');writeDocument(plan,{case_source:source,source_revision:'sha256:'+sha256File(source),reviewer:'agent',classification:[{case_id:'CORE',suite:'smoke',reason:'核心主链路'},{case_id:'OTHER',suite:'regression',reason:'边界回归'}],smoke_workflow:path.join(dir,'smoke.json'),full_workflow:path.join(dir,'full.json')});
  const summary=(passed,stage)=>({outcome:passed?'PASS':'FAIL',total:stage==='smoke'?1:2,counts:{PASS:passed?(stage==='smoke'?1:2):0,FAIL:passed?0:(stage==='smoke'?1:2),ERROR:0,BLOCKED:0,SKIPPED:0,NOT_RUN:0,IN_PROGRESS:0,NO_DATA:0},case_outcomes:stage==='smoke'?{CORE:passed?'PASS':'FAIL'}:{CORE:passed?'PASS':'FAIL',OTHER:passed?'PASS':'FAIL'}});
  const calls=[];
  function execution(smoke=true,full=true){return {next:()=>({status:'EXECUTION_READY'}),execute:async wf=>{const stage=path.basename(wf,'.json');calls.push(stage);const run=path.join(dir,stage+'-run.json');writeDocument(run,{test_task_id:stage,status:'completed',results:{CORE:{attempts:[{outcome:'FAIL',completed_at:new Date().toISOString(),actual:{failure_phase:'business'}}]}}});},summarize:run=>{const stage=path.basename(run).startsWith('smoke')?'smoke':'full';return summary(stage==='smoke'?smoke:full,stage);}};}
  return {dir,file,source,plan,init,calls,execution,tapd};
}
async function failed(t){const f=fixture(t);await f.init();flow.bind(f.file,f.plan);await flow.execute(f.file,f.execution(false));const s=readDocument(f.file);const review=path.join(f.dir,'diagnosis.json');writeDocument(review,{reviewer:'agent',run_sha256:s.smoke.run.sha256,findings:[{case_id:'CORE',classification:'product-defect',expected:'保存一条记录',actual:'没有记录',reason:'已核对需求和数据',evidence:[s.smoke.run],bug:{title:'保存无记录',description:'复现步骤与预期实际',module:'后端',priority:'high',severity:'normal'}}]});flow.review(f.file,review);const env={DINGTALK_CLI_PROFILE:'corp:self',DINGTALK_CONFIRM_CONVERSATION_ID:'conversation',DINGTALK_CONFIRM_OPERATOR_OPEN_ID:'self'};const dws=async args=>args[0]==='aicard'?{data:{valid:true,preflight:{valid:true}}}:args[1]==='message' && args[2]==='send-a2ui-card'?{result:{bizId:'biz'}}:{openMessageId:'message',openConversationId:'conversation'};await flow.requestConfirmation(f.file,{env,dws});f.state=readDocument(f.file);f.event={type:'user_card_action_triggered',event_id:'event',payload:{body:{bizInfoDTO:{bizId:'biz'},operatorDTO:{openDingTalkId:'self'},conversationContextDTO:{openConversationId:'conversation'},triggerTimestamp:Date.now(),a2uiEvent:{action:{name:'acceptance_decision',surfaceId:f.state.card.surface,sourceComponentId:'yes',context:{flow:f.state.id,revision:f.state.card.revision,nonce:f.state.card.nonce,choice:'confirm'}}}}}};f.dws=dws;return f;}
test('smoke must completely pass before full runs; a failure stops the batch',async t=>{
  const f=fixture(t);await f.init();flow.bind(f.file,f.plan);assert.equal((await flow.execute(f.file,f.execution(false))).status,'awaiting-diagnosis');assert.deepEqual(f.calls,['smoke']);
  await assert.rejects(flow.execute(f.file,f.execution()),/NOT_READY/);
});
test('full means the complete case set and both successful stages end the flow',async t=>{
  const f=fixture(t);await f.init();flow.bind(f.file,f.plan);assert.equal((await flow.execute(f.file,f.execution())).status,'finished-passed');assert.deepEqual(f.calls,['smoke','full']);
});
test('partial, skipped and zero-case success never release the full stage',()=>{
  assert.equal(flow.allPassed({outcome:'PASS',total:1,counts:{PASS:0,SKIPPED:1}}),false);
  assert.equal(flow.allPassed({outcome:'PASS',total:0,counts:{PASS:0}}),false);
});
test('ambiguous matches require a specific candidate and never pick the first',async t=>{
  const f=fixture(t);const s=await flow.init(f.file,'模糊名称',{env:{TAPD_WORKSPACE_ID:'123'},tapd:async()=>({complete:true,candidates:[{id:'1',name:'名称A'},{id:'2',name:'名称B'}]})});assert.equal(s.status,'awaiting-requirement-choice');assert.equal(flow.choose(f.file,'2').story.id,'2');
});
test('only this card version, operator and exact decision can submit; repeat clicks do nothing',async t=>{
  const f=await failed(t);let submits=0;
  const opts={dws:f.dws,tapd:async()=>{submits++;return {id:'bug',url:'https://www.tapd.cn/bug'};}};
  const wrong=structuredClone(f.event);wrong.payload.body.operatorDTO.openDingTalkId='other';assert.equal((await flow.handleEvent(f.file,wrong,opts)).status,'ignored');assert.equal(submits,0);
  assert.equal((await flow.handleEvent(f.file,f.event,opts)).status,'finished-confirmed');assert.equal(submits,1);assert.equal((await flow.handleEvent(f.file,f.event,opts)).status,'ignored');assert.equal(submits,1);
});
test('reject ends the flow without any TAPD write or subsequent execution',async t=>{
  const f=await failed(t);f.event.payload.body.a2uiEvent.action.context.choice='reject';f.event.payload.body.a2uiEvent.action.sourceComponentId='no';assert.equal((await flow.handleEvent(f.file,f.event,{dws:f.dws,tapd:()=>assert.fail('must not submit')})).status,'finished-rejected');
});
test('unknown submission is terminal and never replayed',async t=>{
  const f=await failed(t);let calls=0;const opts={dws:f.dws,tapd:async()=>{calls++;throw Error('timeout');}};
  assert.equal((await flow.handleEvent(f.file,f.event,opts)).status,'finished-submission-review');assert.equal((await flow.handleEvent(f.file,f.event,opts)).status,'ignored');assert.equal(calls,1);
});
test('changed confirmation evidence cannot be submitted',async t=>{
  const f=await failed(t);fs.appendFileSync(f.state.confirmation.document.file,'changed');await assert.rejects(flow.handleEvent(f.file,f.event,{dws:f.dws,tapd:()=>assert.fail('no post')}),/EVIDENCE_CHANGED/);
});
test('full-stage failure waits for diagnosis and never automatically replays smoke',async t=>{
  const f=fixture(t);await f.init();flow.bind(f.file,f.plan);const result=await flow.execute(f.file,f.execution(true,false));assert.equal(result.status,'awaiting-diagnosis');assert.equal(result.current_stage,'full');assert.deepEqual(f.calls,['smoke','full']);
});
