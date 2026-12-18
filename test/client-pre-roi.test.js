'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { calculate, redisRequest, compare } = require('../tools/business/client-pre-roi');
const date='2026-12-18';
const row={cdate:date,media:2,pline_form:'cltmain',book_id:'42',placement_mode:'week',os_type:1,consume:'60',
  n_recharge_uv:9,n_subscribe_uv:9,n_active_unsubscribe_uv:0,n_sign_failed_uv:0};
const tier={effective_date:date,pline_form:'cltmain',os_type:1,placement_mode:'week',unsubscribe_rate:0,target_cost:10,computational_const:100};
function calc(extra={}) { return calculate({date,bookId:'42',plineForm:'cltmain',scope:'toutiao',rows:[row],relations:[tier],...extra}); }
test('novel: round cost then contribution then percentage; exact day and OS keys',()=>{
  const {entries,groups}=calc();
  assert.equal(groups[0].rechargeCost,'6.67');assert.equal(groups[0].contribution,'8995.50');
  assert.equal(entries[0].percent,'149.93');assert.equal(entries[0].ratio,'1.4993');
  assert.deepEqual(entries.map(e=>e.key),['BRCLKUIlerBXp','BRCklKosjvtJm']);
  assert.equal(entries[1].ttlSeconds,86400);
});
test('drama: aggregate before division and weight eligible OS groups',()=>{
  const drama={...row,pline_form:'cltplay',n_recharge_uv:1};
  const config={...tier,pline_form:'cltplay'};
  const {entries,groups}=calc({plineForm:'cltplay',rows:[drama,{...drama,consume:20,n_recharge_uv:3},{...drama,os_type:2,consume:20}],
    relations:[config,{...config,os_type:2,target_cost:30}]});
  assert.equal(groups.length,2);
  assert.deepEqual(entries.map(e=>e.percent),['70.00','50.00','150.00']);
});
test('global effective batch and no synthetic fallback to old domains',()=>{
  const result=calc({relations:[{...tier,effective_date:'2026-12-17'},{...tier,pline_form:'cltplay'},{...tier,effective_date:'2026-12-19'}]});
  assert.equal(result.effectiveDate,date);assert.equal(result.groups[0].reason,'NO_TIER');
  assert.equal(result.entries[0].positive,false);assert.equal(result.entries[0].percent,'0.00');
  assert.deepEqual(calc({rows:[]}).entries,[]);
});
test('both cancellation counts, nearest ceiling then floor, ignored app name, tie rejected',()=>{
  const input={rows:[{...row,n_active_unsubscribe_uv:1,n_sign_failed_uv:1,n_subscribe_uv:6}],
    relations:[tier,{...tier,unsubscribe_rate:40,pname:'pkg'},{...tier,unsubscribe_rate:35,pname:'x'}]};
  assert.equal(calc(input).groups[0].unsubscribeRate,'33.33');assert.equal(calc(input).groups[0].tier,'35');
  assert.equal(calc({...input,relations:[tier,{...tier,unsubscribe_rate:12}]}).groups[0].tier,'12');
  assert.throws(()=>calc({relations:[tier,{...tier,target_cost:20}]}),/AMBIGUOUS_TIER/);
});
test('null OS and zero cost count towards total consumption but not eligible denominator',()=>{
  const {entries}=calc({rows:[row,{...row,os_type:null},{...row,os_type:2,n_recharge_uv:0}]});
  assert.equal(entries.length,3);assert.equal(entries[0].validConsume,'60');assert.equal(entries[0].totalConsume,'180');
  assert.equal(entries[0].percent,'149.93');assert.equal(entries[2].percent,'0.00');
});
test('media is explicit, checkout and documented scope differ, cross-line IDs fail closed',()=>{
  const rows=[row,{...row,media:'3',n_recharge_uv:3},{...row,cdate:'2026-12-17'},{...row,book_id:43}];
  assert.equal(calc({rows}).entries[0].percent,'149.93');
  assert.equal(calc({rows,scope:'checkout'}).entries[0].percent,'100.00');
  assert.throws(()=>calc({scope:undefined}),/SCOPE_REQUIRED/);
  assert.throws(()=>calc({rows:[row,{...row,pline_form:'cltplay'}]}),/AMBIGUOUS_BOOK_LINE/);
  assert.throws(()=>calc({date:'2026-02-29'}),/INVALID_DATE/);
  assert.throws(()=>calc({rows:[{...row,consume:undefined}]}),/MISSING_COLUMN/);
});
test('redis batch reads only and rejects missing, stale, malformed or mismatched evidence',()=>{
  const e=calc().entries[0];
  const {steps}=redisRequest(e);
  assert.deepEqual(steps.map(s=>s.op),['get','pttl']);
  assert.ok(steps.every(s=>s.key===e.key && s.node==='auto' && s.db===0));
  const pair=(v,t)=>steps.map((s,i)=>({op:s.op,node:2,db:0,status:'SUCCEEDED',value:i?t:v}));
  assert.equal(compare(e,{status:'SUCCEEDED',result:{items:pair(149.93,86400000)}}).ok,true);
  assert.equal(compare(e,pair(149.9301,1000)).status,'VALUE_MISMATCH');
  assert.equal(compare(e,pair(null,-2)).status,'MISSING');
  assert.equal(compare(e,pair('149.93',1000)).status,'INVALID_VALUE');
  assert.equal(compare(e,pair(149.93,-1)).status,'INVALID_TTL');
  assert.equal(compare(e,pair(149.93,86400001)).status,'INVALID_TTL');
  assert.equal(compare(e,{items:pair(149.93,30),objects:[]}).status,'KEY_MISMATCH');
  assert.equal(compare(e,{status:'PARTIAL',items:pair(149.93,30)}).status,'READ_FAILED');
});
