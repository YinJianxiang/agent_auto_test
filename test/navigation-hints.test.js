'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {bindingHints} = require('../tools/check-planner');
const {caseRevision} = require('../tools/business-verification');
const {hashDefinition} = require('../tools/common');

function batch(change = () => {}) {
  const cases = ['A','B','C'].map(case_id => ({
    case_id, title:case_id, expected:'ok', steps:['open'],
    metadata: {target_system:'demo', binding_scope:{pages:['任务']},
      page_ready:{checks:[{kind:'route',expected:'/tasks'},{kind:'visible',selector:'h1'}]}},
    actions: [{phase:'navigation',action:'goto',url:'/home'},
      {phase:'navigation',action:'expect-visible',selector:'button:text-is("新建")'},
      {phase:'business',action:'click',selector:'#private'}]
  }));
  change(cases[2]);
  const results = {};
  for (const c of cases) {
    const pass = c.case_id === 'C';
    const actual = {case_revision:caseRevision(c),
      action_results:c.actions.slice(0,pass?3:1).map((a,index)=>({index,action:a.action,
        execution_status:'passed',action_revision:hashDefinition(a)}))};
    if (!pass) Object.assign(actual,{failure_phase:'navigation',failed_action:'expect-visible',failed_step:1});
    results[c.case_id]={attempts:[{outcome:pass?'PASS':'FAIL',actual}]};
  }
  return [{results},{cases}];
}

test('same path has mixed outcomes, share diagnosis without copying actions',()=>{
  const args=batch(), before=JSON.stringify(args);
  const hints=bindingHints(...args);
  assert.deepEqual(hints.map(h=>h.navigation.same_path_pass),['C','C']);
  assert.deepEqual(hints[0].navigation.related_failures,['B']);
  assert.match(hints[0].hint,/初始化/);
  assert.doesNotMatch(JSON.stringify(hints),/private|home|新建/);
  assert.equal(JSON.stringify(args),before);
});

test('different verified navigation identifies the prefix only',()=>{
  const args=batch(c=>{c.actions[0].url='/menu'});
  const [h]=bindingHints(...args);
  assert.deepEqual(h.navigation.alternative,{case_id:'C',steps:2});
  assert.equal(h.navigation.same_path_pass,undefined);
});

test('report displays the passing reference and groups failures',()=>{
  const [run,source]=batch();
  source.metadata={};
  const report=require('../tools/run-report').renderRunReport({
    run:{...run,run_id:'R',status:'completed'},source,task:{title:'test',selection:{mode:'all'}},
    reportFile:__filename,summary:{outcome:'FAIL',case_outcomes:{A:'FAIL',B:'FAIL',C:'PASS'},
      counts:{PASS:1,FAIL:2,ERROR:0,BLOCKED:0,NO_DATA:0,SKIPPED:0,NOT_RUN:0,IN_PROGRESS:0}}
  });
  assert.match(report,/同一导航位置共 2 条失败。同路径通过用例 C/);
});

test('reject unrelated, stale, incomplete and superseded evidence',()=>{
  for (const change of [c=>c.metadata.target_system='other',c=>c.actions[0].actor='other',
    c=>c.metadata.page_ready.checks[0].expected='/other',c=>c.metadata.binding_scope.pages=['其他']]) {
    assert.equal(bindingHints(...batch(change))[0].navigation.same_path_pass,undefined);
  }
  for (const change of [a=>a[0].actual.action_results.splice(1),
    a=>a[0].actual.case_revision='stale',a=>a[0].actual.action_results[0].action_revision='old',
    a=>a.push({outcome:'ERROR'})]) {
    const args=batch();
    change(args[0].results.C.attempts);
    assert.equal(bindingHints(...args)[0].navigation.same_path_pass,undefined);
  }
});

test('no navigation repair for business, cleanup or interrupted attempts',()=>{
  for (const patch of [{failure_phase:'business'},{failure_phase:'cleanup'},
    {message:'EXECUTOR_PROCESS_ENDED_WITHOUT_RESULT'}]) {
    const args=batch();
    Object.assign(args[0].results.A.attempts[0].actual,patch);
    assert.equal(bindingHints(...args)[0].navigation,undefined);
  }
});
