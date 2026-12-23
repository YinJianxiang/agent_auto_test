'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const {randomUUID} = require('node:crypto');
const store = require('../tools/output-store');
const {preview,dispatch,observe} = require('../tools/capabilities/tt-trigger');
const {sha256File} = require('../tools/common');

function fixture(t) {
  assert.notEqual(store.OUTPUT,path.join(store.ROOT,'output'));
  const item = store.requirement({key:randomUUID(),title:'offline test'});
  const context = {run_id:'test-run',task_id:'unit',case_id:'filter',step_id:'trigger',requirement_dir:item.dir};
  const today = new Date().toLocaleDateString('sv-SE',{timeZone:'Asia/Shanghai'});
  const scope = {ruleName:'local-fixture', bookId:'book-unit', channelPrefix:'CE', plineForm:'syhplay', account:'111',
    projectIds:['201','202'],expectedIds:['201'],businessDate:today,
    ownedRows:['201','202'].map((project_id,i)=>({id:i+1,project_id,cdate:today}))};
  const result = {rule_id:7,rule_name:scope.ruleName,project_id:'201',account:scope.account,do_type:1,agent_user_name:'-1',cdate:today};
  const db = {ad_data_control_rule:[{id:7,name:scope.ruleName,status:1,do_type:1,effective_book_ids:scope.bookId,
    channel_prefix:'CE',pline_form:'syhplay',data_type:'project'}],
    ad_advertiser_hm_project_day:scope.ownedRows.map(r=>({...r,agent_user_name:'-1',agent_user_id:null,account:'111',channel_code:'CE-local'}))};
  const state = {context,ruleId:7,scope,db,result,submitted:0,time:0};
  state.clock = {now:()=>state.time,sleep:async ms=>{state.time+=ms;}};
  const env = {DATA_ENVIRONMENT:'market-admin-test', MARKET_JOB_BASE_URL:'https://offline.invalid'};
  state.env = env;
  t.mock.method(require('../tools/data/config'),'load',()=>({env}));
  t.mock.method(require('../tools/data/session'),'operate',async (provider,action,input,options)=>{
    assert.deepEqual([provider,action,options.purpose],['mysql','query','verify']);
    const rows = db[input.table] || [];
    return {status:'SUCCEEDED',operation_id:randomUUID(),result:{rows,rowCount:rows.length,truncated:!!state.truncated}};
  });
  t.mock.method(require('../tools/tool-execution'),'executeTool',async request=>{
    const dry = request.args.includes('--dry-run');
    assert.deepEqual(request.args.slice(0,4),['--ids','7','--base-url','https://offline.invalid/market-job']);
    if (!dry) {state.submitted++; if (state.unknown) return {status:'TIMED_OUT'};}
    const receipt = {operation:'trigger_bytedance_data_control',dry_run:dry,ok:true,rule_table:'ad_data_control_rule',
      reconciliation_required:false,request_count:dry?0:1,status:dry?'dry-run':'submitted-not-verified',method:'GET',
      handler:'DataControlSchedule',rule_ids:['7'],http_status:200,response:'OK',
      url:request.args[3]+'/api/doJob/DATACONTROL/com.dz.glory.job.schedule.DataControlSchedule%23process0:7'};
    const directory = store.allocate(store.area(item,'analysis','fake-tool'));
    const file = path.join(directory,'receipt.json'); fs.writeFileSync(file,JSON.stringify(receipt));
    return {status:'SUCCEEDED',directory,artifacts:[{file:'receipt.json',sha256:sha256File(file)}]};
  });
  return state;
}

test('TT dispatch validates one offline preview and independent hit controls over the complete stability window',async t=>{
  const s = fixture(t);
  await assert.rejects(dispatch(s),/PREVIEW_REQUIRED/);
  s.preview = await preview(s);
  assert.equal(s.submitted,0);
  const ticket = await dispatch(s);
  assert.equal(s.submitted,1);
  assert.ok(fs.existsSync(ticket.intentFile));
  await assert.rejects(dispatch(s),/ALREADY_DISPATCHED/);
  s.db.ad_data_control_log=[s.result];
  const result = await observe({ticket},s.clock);
  assert.equal(result.operationIds.length,2);
  assert.equal(s.time,4000);
  for (const rows of [[s.result,s.result],[{...s.result,project_id:'202'}],[{...s.result,account:'other'}]]) {
    s.db.ad_data_control_log=rows;
    await assert.rejects(observe({ticket},s.clock),/UNEXPECTED_RESULT/);
  }
  s.db.ad_data_control_log=[];
  await assert.rejects(observe({ticket,timeoutMs:5000},s.clock),/OBSERVATION_TIMEOUT/);
  assert.equal(s.submitted,1);
});

test('TT no trigger with ambient account, real project, existing user, unsafe rule, changed row, missing controls or truncation', async t=>{
  const s = fixture(t);
  await assert.rejects(preview({...s,ruleId:'1_2'}),/INVALID_RULE/);
  s.preview = await preview(s);
  for (const key of ['ad_account','sys_user','ad_tt_project','ad_tt_uni_project','ad_data_control_log']) {
    s.db[key]=[{}]; await assert.rejects(dispatch(s),/NOT_ISOLATED/); delete s.db[key];
  }
  s.db.ad_data_control_rule[0].do_type=2;
  await assert.rejects(dispatch(s),/RULE_MISMATCH/);
  s.db.ad_advertiser_hm_project_day[0].agent_user_name='real';
  await assert.rejects(dispatch(s),/UNSAFE_SAMPLE/);
  s.truncated = true;
  await assert.rejects(dispatch(s),/INCOMPLETE_QUERY/);
  s.scope.expectedIds=[];
  await assert.rejects(dispatch(s),/INVALID_TARGETS/);
  s.env.MARKET_JOB_BASE_URL='https://changed.invalid';
  await assert.rejects(dispatch(s),/PREVIEW_REQUIRED/);
  assert.equal(s.submitted,0);
});

test('TT interruption leaves durable intent, new previews cannot cause replay',async t=>{
  const s = fixture(t); s.preview = await preview(s); s.unknown=true;
  await assert.rejects(dispatch(s),e=>e.reconciliation_required && fs.existsSync(e.intentFile));
  s.preview=await preview(s);
  await assert.rejects(dispatch(s),/ALREADY_DISPATCHED/);
  assert.equal(s.submitted,1);
});
