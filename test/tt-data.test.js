'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const {createTTData} = require('../tools/capabilities/tt-data');

const actions = ['close_auto','close_review','observe','keep'];
const inputs = actions.map((final_action,i)=>({alias:'ABCDE'[i],final_action,pred_hi:null}));
const values = (...nums) => nums.map((pred_hi,i)=>({alias:'ABCDE'[i],final_action:null,pred_hi}));
const cases = [
  [[inputs[0],values(null,null)[1]],'AB'], [inputs,'AB'],
  [[{...inputs[0],yesterday:'keep'},{...inputs[1],final_action:'keep',yesterday:'close_auto'}],'A'],
  [values(.79,.80,.81),'BC'], [values(0,null,.01,.8),'CD'],
  [values(.6,.9,.6,.9,0).map((v,i)=>({...v,final_action:actions[i] || 'close_review'})),'A'],
  ...[...'ABCD'].map(alias=>[inputs,alias]), [inputs,'ABCD'],
].map(([inputs,expected],i)=>({inputs,expected:[...expected],key:`unit-${i}`,name:`offline-${i}`}));

function mock(t) {
  const temp = fs.realpathSync(os.tmpdir());
  const dir = fs.mkdtempSync(path.join(temp,'tt-data-'));
  t.after(()=>{
    assert.equal(fs.realpathSync(dir),dir);
    assert.equal(path.dirname(dir),temp);
    assert.match(path.basename(dir),/^tt-data-\w{6}$/);
    fs.rmSync(dir,{recursive:true,force:true});
  });
  const options = {dir,date:'2025-03-01',runId:'offline',mode:'filter-only-no-media-account'};
  const fixture = {id:'37',project_name:'sample',project_id:'58',media:'2',pline_form:'syhplay',book_id:'92',
    app_name:'local',release_ver:2,delivery_mode:'自动投放',media_free:'27',project_status:'启用中',cdate:'2025-02-25'};
  const state = {rows:[],inserts:0,removed:0,calls:0,db:'local',date:options.date};
  const session = {day:()=>state.date,target:()=>state.db,call:async(provider,action,input,opts)=>{
    assert.equal(provider,'mysql');
    const res = {status:'SUCCEEDED',operation_id:`fake-${++state.calls}`};
    if (action==='query') {
      assert.equal(opts.purpose,'verify');
      let rows=[];
      if (input.orderBy) rows=[{...fixture,project_name:'SIM-old',book_id:'22'},{...fixture,book_id:'31'},fixture];
      else if (Array.isArray(input.where.book_id)) rows=[{book_id:'31'}];
      else if (input.table==='ad_data_control_rule' && input.where.status) {
        assert.equal(input.where.do_type,'1');
        assert.equal(input.where.effective_book_ids,'92');
        rows=[{id:'81'}];
      } else if (input.table===state.conflict) rows=[{id:'123'}];
      else if (input.table==='ad_advertiser_hm_project_day') rows=state.rows;
      return {...res,result:{rows,rowCount:rows.length,truncated:false}};
    }
    if (opts.dryRun) return res;
    if (action==='insert') {
      assert.equal(opts.purpose,'prepare');
      state.inserts++;
      if (state.unknown) return {...res,transaction:'COMMIT_UNKNOWN',status:'FAILED'};
      state.rows=input.rows.map((row,i)=>({...row,id:String(i+101)}));
      if (state.drift) state.rows[0].pred_hi=0;
      return {...res,transaction:'COMMITTED',result:{steps:[{verified:true,primaryKey:['id'],identifiers:state.rows.map(({id})=>({id}))}]}};
    }
    assert.equal(action,'batch');
    assert.equal(opts.purpose,'cleanup');
    const steps = input.steps.map(({op,table,where,expected})=>{
      assert.equal(op,'delete');assert.equal(expected,1);assert.equal(table,'ad_advertiser_hm_project_day');
      const {id,account,channel_code,book_id,cdate,project_name,project_id}=state.rows.pop();
      assert.deepEqual(where,{id,account,channel_code,book_id,cdate,project_name,project_id});
      state.removed++;
      return {verified:true,affectedRows:1};
    });
    return {...res,transaction:'COMMITTED',result:{steps}};
  }};
  const manifest = () => JSON.parse(fs.readFileSync(path.join(dir,'tt-data','unit-0.json'),'utf8'));
  return {session,options,state,manifest};
}

test('do not create inputs for a baseline that cannot be selected in the current UI',async t=>{
  const {session,options,state}=mock(t);
  await assert.rejects(createTTData(options,{...session,selectable:async()=>false}),/NO_ISOLATED_BOOK/);
  assert.equal(state.inserts,0);
});

test('filter-only: all 11 fixture rounds (8 data cases) include 40 projects, 42 rows and exact cleanup',async t=>{
  const {session,options,state}=mock(t);
  const data=await createTTData(options,session);
  assert.equal(data.book_id,'92');
  const projects=new Set();
  for (const round of cases) {
    const plan=await data.preview(round);
    assert.deepEqual(plan.expectedIds,round.expected.map(k=>plan.byAlias[k]));
    await data.withRound(round, async model=>{
      assert.deepEqual(model.ids,plan.ids);
      assert.equal(model.ownedRows.length,model.rows.length);
      assert.equal(model.ruleId,'81');
      for (const row of model.rows) {
        assert.match(row.project_id,/^89\d{17}$/);
        assert.equal(row.agent_user_id,null);assert.equal(row.agent_user_name,'-1');
        assert.equal(row.project_create_time,'2025-02-28 10:00:00');
        projects.add(row.project_id);
      }
      model.ownedRows[0].id='foreign'; // must not influence cleanup
    });
    assert.deepEqual(state.rows,[]);
  }
  assert.equal(state.inserts,11);assert.equal(projects.size,40);assert.equal(state.removed,42);
});

test('reject non-simulation and supplied account before any use of data session; reject user and media collisions', async t=>{
  const {session,options,state}=mock(t);
  await assert.rejects(createTTData({...options,mode:'live'},session),/FILTER_ONLY/);
  await assert.rejects(createTTData({...options,account:'123'},session),/FILTER_ONLY/);
  assert.equal(state.calls,0);
  for (const conflict of ['ad_account','sys_user']) {
    state.conflict=conflict;
    await assert.rejects(createTTData(options,session),/ISOLATION_CONFLICT/);
  }
  assert.equal(state.inserts,0);
});

test('post-preview collision or business day drift prevents any insert',async t=>{
  const {session,options,state}=mock(t), data=await createTTData(options,session);
  await data.preview(cases[0]);
  state.conflict='ad_tt_uni_project';
  await assert.rejects(data.withRound(cases[0],assert.fail),/ISOLATION_CONFLICT/);
  state.date='2025-03-02';
  await assert.rejects(data.withRound(cases[0],assert.fail),/BUSINESS_DAY_CHANGED/);
  assert.equal(state.inserts,0);
});

for (const scenario of ['drift','callback','unknown','target']) test(`fixture reconciliation: ${scenario}`,async t=>{
  const {session,options,state,manifest}=mock(t), data=await createTTData(options,session);
  await data.preview(cases[0]);state[scenario]=true;
  const ambiguous = ['unknown','target'].includes(scenario);
  await assert.rejects(data.withRound(cases[0],async ()=>{
    if (scenario==='target') state.db='other';
    else throw Error('callback-error');
  }),{drift:/READBACK_MISMATCH/,callback:/callback-error/,unknown:/DATA_OPERATION_NOT_VERIFIED/,target:/TARGET_CHANGED/}[scenario]);
  assert.equal(manifest().status,ambiguous?'RECONCILE':'CLEANED');
  assert.equal(state.removed,ambiguous?0:2);
  await assert.rejects(data.withRound(cases[0],assert.fail),/PREVIEW_REQUIRED/);
  assert.equal(state.inserts,1);
});
