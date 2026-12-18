'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {withOwnedRows}=require('../tools/data/owned-rows');
const {run}=require('../tools/data-cli');
const {submit}=require('../tools/business/pre-roi-refresh');
const {today,verifyTwoRounds}=require('../tools/business/pre-roi-check');
function temp(t) {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'agent-data-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));return dir;
}
test('in-memory plan: read purposes cannot write; no input values in audit',async t=>{
  const root=temp(t);
  fs.writeFileSync(path.join(root,'.env'),'DATA_ENVIRONMENT=market-admin-test\nDB_HOST=localhost\nDB_PORT=3306\nDB_USER=demo\nDB_PASSWORD=private-value\nDB_NAME=demo\nDB_DATABASE=demo\nDATA_MYSQL_WRITE=true\nDATA_MYSQL_WRITE_TABLES=items\nDATA_MYSQL_WRITE_TARGET=localhost:3306/demo\n');
  for(const purpose of ['query','verify','diagnose','prepare','cleanup']) {
    const reply=await run([],root,()=>assert.fail('dry-run connected'),undefined,{provider:'mysql',action:'delete',input:{table:'items',where:{id:'secret-value'},expected:1},dryRun:true,purpose});
    if(['prepare','cleanup'].includes(purpose)) assert.equal(reply.status,'SUCCEEDED',reply.error);
    else assert.equal(reply.error,'READ_ONLY_PURPOSE');
    assert.doesNotMatch(fs.readFileSync(path.join(root,reply.evidence),'utf8'),/secret-value|private-value/);
  }
});
test('guard lease cleanup after failed business check, reverse dependencies, verify absence',async t=>{
  const dir=temp(t),ops=[];
  const rows=['parent','child'].map(table=>({table,row:{id:1},identity:{id:1}}));
  const call=async(p,a,input,o)=>{
    ops.push(o.purpose);
    if(o.purpose==='cleanup')assert.deepEqual(input.steps.map(s=>[s.table,s.where.id]),[['child',1],['parent',1]]);
    return {operation_id:'test',status:'SUCCEEDED',transaction:'COMMITTED',result:{rowCount:0,steps:rows.map(()=>({verified:true,primaryKey:['id'],identifiers:[{id:1}]}))}};
  };
  await assert.rejects(withOwnedRows(rows,async()=>{rows[0].identity.id=2;throw Error('business');},{dir,target:()=>1,call}),/business/);
  assert.deepEqual(ops,['prepare','cleanup','verify','verify']);
  assert.equal(JSON.parse(fs.readFileSync(path.join(dir,fs.readdirSync(dir)[0]))).status,'CLEANED');
});
test('uncertain preparation never replays or deletes',async t=>{
  const dir=temp(t);let calls=0;
  await assert.rejects(withOwnedRows([{table:'demo',identity:{id:1},row:{id:1}}],assert.fail,{dir,target:()=>1,call:async()=>{calls++;return {status:'FAILED',transaction:'COMMIT_UNKNOWN'};}}),/PREPARE_NOT_VERIFIED/);
  assert.equal(calls,1);
});
test('refresh strict acknowledgement and transport failure, no redirects or retries',async()=>{
  let n=0;
  const request={get:async(_,opts)=>{n++;assert.equal(opts.maxRedirects,0);assert.equal(opts.maxRetries,0);return {status:()=>200,text:()=>n===1?'"OK,TraceId:CLIENTREFRESHPREROI.1"':'OK,TraceId:OTHER'};}};
  assert.equal(await submit(request,'test'),'CLIENTREFRESHPREROI.1');await assert.rejects(submit(request,'test'),/SUBMISSION_UNKNOWN/);assert.equal(n,2);
});
function scenario(failure) {
  const date=today();let requests=0,rows=[],cleaned=false;
  const samples=['cltmain','cltplay'].map((pline_form,i)=>({isolationReviewed:true,baselineDate:'2000-01-01',baselineChannel:'old',nextRecharge:6,
    row:{pline_form,book_id:String(10+i),channel_code:'channel'+i,media:'2',cdate:date,account:'demo'+i,app_name:'demo',placement_mode:'a',os_type:'1',active:10,consume:60,n_recharge_uv:3,n_subscribe_uv:3,n_active_unsubscribe_uv:0,n_sign_failed_uv:0}}));
  const call=async(provider,op,input)=>{
    let result;
    if(provider==='mysql') {
      if(op==='batch') {
        for(const s of input.steps){assert.equal(s.op,'update');Object.assign(rows.find(r=>r.book_id===s.where.book_id),s.values);}
        return {status:'SUCCEEDED',transaction:'COMMITTED'};
      }
      let found;
      if(input.groupBy)found=[{effective_date:date}];
      else if(input.where.effective_date)found=samples.map(({row})=>({effective_date:date,pline_form:row.pline_form,os_type:1,placement_mode:'a',unsubscribe_rate:0,target_cost:10,computational_const:100}));
      else if(input.table==='ad_account')found=[{status:'1'}];
      else if(input.where.channel_code==='old')found=[{channel_code:'old',placement_mode:'a'}];
      else if(input.columns[0].fn==='COUNT')found=[{n:rows.length+(failure==='shared'?800:0)}];
      else if(Object.values(input.where).some(Array.isArray))found=failure in input.where?[{account:'foreign'}]:rows;
      else found=rows.filter(r=>r.book_id===input.where.book_id);
      result={rows:found,truncated:false};
    } else {
      assert.ok(['exists','type','batch'].includes(op));
      const item=(op,value,node=1)=>({node,db:0,status:'SUCCEEDED',op,value});
      if(op==='batch') {
        assert.deepEqual(input.steps.map(s=>s.op),['get','pttl']);
        result={items:[item('get',requests===1?50:100),item('pttl',86399995)]};
      } else if(op==='exists')result={items:[item(op,0)]};
      else result={items:[item(op,'string'),item(op,failure==='duplicate'?'string':'none',2)]};
    }
    return {status:'SUCCEEDED',result};
  };
  const lease=async(fixtures,work)=>{rows=fixtures.map(f=>({...f.row}));try{return await work({id:'fake'});}finally{cleaned=true;}};
  const trigger=async()=>{requests++;return {status:failure==='unknown'?'SUBMISSION_UNKNOWN':'SUBMITTED_NOT_VERIFIED'};};
  return {execute:sharedRefreshApproval=>verifyTwoRounds(samples,{sharedRefreshApproval,lease,call,trigger,wait:async()=>{}}),state:()=>[requests,cleaned]};
}
test('simulated two-round orchestration: four keys per round, no Redis mutation',async()=>{
  const s=scenario();const result=await s.execute();assert.deepEqual(result.map(r=>r.map(c=>c.actual)),[[50,50,50,50],[100,100,100,100]]);assert.deepEqual(s.state(),[2,true]);
});
test('shared batch blocks real-world scope before any submission',async()=>{
  const s=scenario('shared');await assert.rejects(s.execute(),/SHARED_REFRESH_AUTHORIZATION_REQUIRED/);assert.deepEqual(s.state(),[0,true]);
});
const approval={date:today(),operation:'CLIENTREFRESHPREROI',environment:'market-admin-test',allEligible:true,reference:'test-only'};
test('explicit shared approval allows unrelated data beyond page limits',async()=>{
  const s=scenario('shared');await s.execute(approval);assert.deepEqual(s.state(),[2,true]);
});
test('old approval cannot authorize shared refresh',async()=>{
  const s=scenario('shared');await assert.rejects(s.execute({...approval,date:'2001-01-01'}),/AUTHORIZATION_REQUIRED/);
});
for(const field of ['book_id','channel_code','account'])test('shared approval never authorizes collision on '+field,async()=>{
  const s=scenario(field);await assert.rejects(s.execute(approval),/ISOLATION_CONFLICT/);assert.deepEqual(s.state(),[0,false]);
});
for(const failure of ['unknown','duplicate'])test('simulated '+failure+' stops before second update and cleans',async()=>{
  const s=scenario(failure);await assert.rejects(s.execute(),/REFRESH_UNCONFIRMED|CACHE_NOT_VERIFIED/);assert.deepEqual(s.state(),[1,true]);
});
