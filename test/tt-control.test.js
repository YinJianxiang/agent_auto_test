'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {bind,reconcile}=require('../tools/capabilities/tt-control');
const cases=[{case_id:'filter1',metadata:{rounds:[{case_id:'filter1',round:1,selected:[],metric:'消耗',op:'>=',threshold:1,
  expected:['A'],excluded:['B'],inputs:[{alias:'A',yesterday:'observe'},{alias:'B'}]}]}},
  {case_id:'page1',metadata:{rounds:[]}}];
const plan={mode:'filter-only-no-media-account',pages:{page1:'entry'},filters:['filter1'],clearAfterSave:[],
  expected:{cases:2,rounds:1,projects:2,rows:3}};
test('bind original scope, reject incomplete or duplicated inventory and arbitrary operations',()=>{
  assert.deepEqual(bind(cases,plan).map(x=>x.scenario),['entry','filter']);
  assert.throws(()=>bind(cases.slice(1),plan));
  assert.throws(()=>bind(cases,{...plan,pages:{page1:'submit'}}));
  assert.throws(()=>bind(cases,{...plan,mode:'media'}));
  assert.throws(()=>bind(cases,{...plan,expected:{...plan.expected,rows:2}}));
  const bad=structuredClone(cases);bad[0].metadata.rounds[0].excluded=['A'];
  assert.throws(()=>bind(bad,plan));
});
test('final record checks fail closed on duplicates, outsiders, late hits, notifications, enabled rules or leftover data',()=>{
  const date='2026-01-01', completed=[{id:1,name:'sample',account:'mock',expectedIds:['2']}];
  const hit={rule_id:1,rule_name:'sample',account:'mock',project_id:'2',agent_user_name:'-1',do_type:1,cdate:date};
  const snapshot={rules:[{id:1,name:'sample',status:2,do_type:1}],hits:[hit],cross:[hit],remaining:[],messages:[]};
  reconcile(completed,snapshot,date);
  for(const change of [{hits:[]},{hits:[hit,hit]},{cross:[hit,hit]},{hits:[{...hit,cdate:'2025-12-01'}]},
    {hits:[{...hit,account:'unknown'}]},{messages:[{}]},{remaining:[{}]},{rules:[{...snapshot.rules[0],status:1}]}]) {
    assert.throws(()=>reconcile(completed,{...snapshot,...change},date));
  }
});
