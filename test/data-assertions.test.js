'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { actionCapabilities, actionValidationIssues, performAction, runtimeValues } = require('../tools/playwright-runner');
const { redact } = require('../tools/common');
const { ASSERTION_ACTIONS } = require('../tools/action-contract');
const mysql = {action:'assert-data',provider:'mysql',operation:'query',secret:{
  input:{table:'private_table',where:{id:'${FIXTURE:id}'}},
  expect:[{path:'rowCount',equals:1},{path:'truncated',equals:false},{path:'rows.0.state',equals:'private_expected'}]}};
const redis = {action:'assert-data',provider:'redis',operation:'get',secret:{
  input:{node:1,key:'private_key'},expect:[{path:'items.0.value',equals:'private_expected'}]}};
const id = 'bffc0e54-97a5-4b10-b8fb-0dbed4948bc4';
const reply = result => ({status:'SUCCEEDED',operation_id:id,result});
const redisReply = value => reply({items:[{status:'SUCCEEDED',value}]});
const policy = () => ({environment_ref:'market-admin-test',execution_policy:{allowed:['db-read'],forbidden:[]}});
const context = dataOperate => ({task:policy(),run:policy(),environment:{market_admin_from_env:true,database_mode:'read-only'},values:runtimeValues({id:42}),dataOperate});

test('assert-data is opt-in, declares db-read, keeps old query and UI actions independent',()=>{
  assert.equal(ASSERTION_ACTIONS.has('assert-data'),true);
  assert.deepEqual(actionCapabilities([mysql,redis]),['db-read']);
  assert.deepEqual(actionCapabilities([{action:'goto'}]),[]);
  assert.deepEqual(actionCapabilities([{action:'db-query',sql:'SELECT 1'}]),['db-read']);
  assert.deepEqual(actionValidationIssues([mysql,redis]),[]);
  assert.deepEqual(actionCapabilities([{...redis,capability:'ui-write'}]),['ui-write','db-read']);
});

test('actual dispatch uses session verify signature, supports fixture inputs, and evidence excludes data',async()=>{
  const calls=[];
  const ctx=context(async (...args)=>{
    calls.push(args);
    return args[0]==='mysql' ? reply({rowCount:1,truncated:false,rows:[{state:'private_expected',value:'private_actual'}]}) : redisReply('private_expected');
  });
  for(const action of [mysql,redis]) {
    const result=await performAction(null,action,ctx);
    assert.equal(result.verified,true);assert.equal(result.operation_id,id);
    assert.doesNotMatch(JSON.stringify({input:redact(action),result}),/private_|FIXTURE|rowCount/);
  }
  assert.deepEqual(calls,[['mysql','query',{table:'private_table',where:{id:42}},{purpose:'verify'}],
    ['redis','get',{node:1,key:'private_key'},{purpose:'verify'}]]);
  assert.deepEqual(Object.keys(ctx.values),['id']);
});

test('closed read allowlist rejects writes, batch, raw SQL and invalid assertions before dispatch',async()=>{
  let calls=0;
  const ctx=context(async()=>{calls++;});
  ctx.run.execution_policy.allowed.push('direct-db-write');
  const invalid=[...['insert','batch','update','delete'].map(operation=>({...mysql,operation})),
    ...['del','batch','set','eval','hset','flushdb','keys','expire','__proto__'].map(operation=>({...redis,operation})),
    {...mysql,provider:'other'},{...mysql,saveAs:'x'}, {...mysql,secret:{...mysql.secret,input:{table:'x',sql:'private_sql'}}},
    {...redis,secret:{...redis.secret,input:{node:1,key:'x',command:'set'}}},
    ...[[],[{path:'items.0.value'}],[{path:'items.0.value.__proto__',equals:null}],
      [{path:'items.0.value',equals:'${RESULT:prior.value}'}],[{path:'items.0.value',equals:'[REDACTED]'}],
      [{path:'items.0.value',min:3,max:2}]].map(expect=>({...redis,secret:{...redis.secret,expect}}))];
  for(const action of invalid) {
    assert.match(actionValidationIssues([action])[0],/DATA_ASSERT_INVALID/);
    await assert.rejects(performAction(null,action,ctx),/DATA_ASSERT_INVALID/);
  }
  assert.equal(calls,0);
});

test('task and run must both authorize db-read on the exact project environment',async()=>{
  let calls=0;
  for(const scope of ['task','run']) for(const change of [s=>s.execution_policy.allowed=[],s=>s.execution_policy.forbidden=['db-read'],s=>s.environment_ref='other']) {
    const ctx=context(async()=>{calls++;});change(ctx[scope]);
    await assert.rejects(performAction(null,redis,ctx),/DATA_ASSERT_(READ|ENVIRONMENT)_DENIED/);
  }
  const ctx=context(async()=>{calls++;});ctx.environment.database_mode='disabled';
  await assert.rejects(performAction(null,mysql,ctx),/DATA_ASSERT_READ_DENIED/);
  assert.equal(calls,0);
});

test('failed, partial, skipped and malformed replies or session errors never leak into evidence',async()=>{
  for (const stub of [()=>{throw Error('private_error');},()=>({status:'PARTIAL',error:'private_error'}),
    ()=>reply({items:[{status:'SKIPPED'}]}),()=>({...redisReply('private_expected'),dry_run:true}),()=>null]) {
    await assert.rejects(performAction(null,redis,context(stub)),{message:'DATA_ASSERT_QUERY_FAILED'});
  }
  for (const v of ['private_actual','[REDACTED]',null,undefined]) {
    await assert.rejects(performAction(null,redis,context(()=>redisReply(v))),{message:'DATA_ASSERT_MISMATCH'});
  }
});

test('strict null versus absent path, and numeric bounds reject text coercion',async()=>{
  const check=async (expect,value)=>performAction(null,{...redis,secret:{...redis.secret,expect:[{path:'items.0.value',...expect}]}},context(()=>redisReply(value)));
  assert.ok((await check({equals:null},null)).verified);
  await assert.rejects(check({equals:null},undefined),/MISMATCH/);
  assert.ok((await check({min:1,max:4},4)).verified);
  await assert.rejects(check({min:1},'4'),/MISMATCH/);
  await assert.rejects(check({min:1},0),/MISMATCH/);
});
