'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { ROOT, writeDocument, sha256File, readDocument } = require('../tools/common');
const { createTestTask } = require('../tools/test-task-state');
const { createRun } = require('../tools/run-state');
const { renderRunReport } = require('../tools/run-report');

function input() {
  return { reportFile:path.join(ROOT,'.test-workbench','example','report.md'),
    run:{ run_id:'R',status:'running',results:{},data_fixtures:{status:'error'} },
    task:{ title:'Report task',selection:{mode:'all'} },
    source:{ metadata:{ scope:'test scope',metric_source:{field_mapping_assumption:'not verified'} },cases:[
      { case_id:'A',title:'A',steps:['open'],expected:'value',actions:[{action:'goto',url:'data:text/html,A'}] },
      { case_id:'B',title:'B',steps:['open'],expected:'value',actions:[] }] },
    summary:{outcome:'ERROR',counts:{PASS:0,FAIL:0,ERROR:0,BLOCKED:1,NO_DATA:0,SKIPPED:0,NOT_RUN:1,IN_PROGRESS:0},case_outcomes:{A:'BLOCKED',B:'NOT_RUN'}} };
}

test('highlights lead with reviewed failures and include unexecuted cases',()=>{
  const data=input();
  data.run.results.A={attempts:[{outcome:'BLOCKED',completed_at:'now',actual:{message:'Missing fixture',failed_step:0}}]};
  data.diagnosis={findings:[{case_id:'A',actual:'No eligible account',reason:'Fixture account expired',cause_status:'confirmed'}],limitations:['B has not run']};
  const report=renderRunReport(data),focus=report.slice(0,report.indexOf('## 执行统计与验收范围'));
  assert.match(focus,/需要关注 2 条/);
  assert.match(focus,/已确认：Fixture account expired/);
  assert.match(focus,/第 1 步/);
  assert.match(focus,/B.*未执行/);
  assert.match(focus,/B has not run/);
  assert.doesNotMatch(focus,/Run：/);
});
test('report separates unexecuted, blocked, cleanup error and unverified business scope',()=>{
  const data=input();data.run.results.A={attempts:[{outcome:'BLOCKED',completed_at:'now',actual:'no data',evidence:['../../outside.png']}]};
  const report=renderRunReport(data);
  assert.match(report,/B — 未执行/);
  assert.match(report,/A — 阻塞/);
  assert.match(report,/数据清理：\*\*执行错误/);
  assert.match(report,/业务规则覆盖率：未评估/);
  assert.match(report,/数据映射假设/);
  assert.doesNotMatch(report,/outside.png/);
  delete data.run.data_fixtures;
  data.task.data_fixtures=[{id:'f'}];
  assert.match(renderRunReport(data),/尚未记录，不能确认已清理/);
});
test('report escapes table/html content and known credential values',()=>{
  const data=input();const old=process.env.REPORT_TEST_SECRET;process.env.REPORT_TEST_SECRET='private-example';
  try {
    data.task.title='<script>|[link](x) private-example';
    const report=renderRunReport(data);
    assert.doesNotMatch(report,/<script>|private-example|\[link\]/);
    assert.match(report,/&lt;script&gt;/);
  } finally { if(old===undefined)delete process.env.REPORT_TEST_SECRET;else process.env.REPORT_TEST_SECRET=old; }
});
test('model report imports only matching Run and latest attempt; changed attempts invalidate scores',t=>{
  const {hash}=require('../tools/model-grader');
  const data=input(),dir=path.join(ROOT,'.test-workbench','model-report-tests',randomUUID());
  fs.mkdirSync(dir,{recursive:true});t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  data.reportFile=path.join(dir,'report.md');
  const attempt={attempt_id:'A1',completed_at:'now',outcome:'FAIL',actual:'wrong'};
  data.run.results.A={attempts:[attempt]};
  const report={kind:'model-grades',binding:{run_id:'R',attempts:{A:hash(attempt)}},grades:[{case_id:'A',status:'GRADED',score:100,hard_status:'FAIL',final_verdict:'FAIL',dimensions:[]}]};
  writeDocument(path.join(dir,'model-scores.json'),report);
  assert.match(renderRunReport(data),/100 \| FAIL \| FAIL/);
  data.run.results.A.attempts.push({...attempt,attempt_id:'A2'});
  assert.match(renderRunReport(data),/已拒绝展示为有效评分/);
});
test('standard CLI writes a readable failure report with exact mismatch and screenshot',async()=>{
  const key=randomUUID();
  const file=path.join(ROOT,'.test-workbench','report-tests',key,'cases.json');
  writeDocument(file,{ metadata:{scope:'Local synthetic table only'},cases:[{case_id:'M',title:'金额检查',steps:['打开本地表格','校验金额'],expected:'金额等于2',actions:[
    {action:'goto',url:'data:text/html,<h1>BEFORE</h1>',screenshot:true},
    {action:'screenshot'},
    {action:'goto',url:'data:text/html,<table><thead><tr><th>ID</th><th>Amount</th></tr></thead><tbody><tr><td>a</td><td>1</td></tr></tbody></table>',screenshot:true},
    {action:'expect-table-records',selector:'table',keyColumns:['ID'],records:[{ID:'a',Amount:2}]}]}]});
  const task=createTestTask({schema_version:1,test_task_id:`REPORT-${key}`,title:'Local report test',status:'planned',
    case_source:{kind:'file',ref:path.relative(ROOT,file),revision:`sha256:${sha256File(file)}`},selection:{mode:'all'},environment_ref:'test-210',
    actors:{primary:{account_profile:'anonymous'}},execution_policy:{allowed:[],forbidden:[]},data_refs:[]});
  const run=createRun({taskFile:task.file});
  let result;
  try { await promisify(execFile)(process.execPath,[path.join(ROOT,'tools/playwright-cli.js'),'--run',run.file],{windowsHide:true});assert.fail('negative control must fail'); }
  catch(error){assert.equal(error.code,1);result=JSON.parse(error.stdout);}
  const report=fs.readFileSync(result.report_file,'utf8');
  const current=readDocument(path.join(path.dirname(result.report_file),'current-report.json'));
  assert.equal(readDocument(current.state_file).counts.FAIL,1);
  assert.match(report,/需求当前总报告/);
  assert.match(report,/本次结果：失败/);
  assert.match(report,/Amount \| 2 \| 1 \| 失败/);
  assert.match(report,/失败位置：第 4 步/);
  assert.match(report,/Local synthetic table only/);
  assert.match(report,/第 1 步截图/);
  assert.match(report,/第 4 步失败/);
  const attempt=readDocument(run.file).results.M.attempts[0];
  assert.equal(attempt.actual.comparison.actual,'1');
  assert.equal(attempt.evidence.filter(ref=>ref.endsWith('.png')).length,4);
  const diagnostic=attempt.evidence.find(ref=>ref.endsWith('.failure.json'));
  assert.ok(diagnostic);
  assert.equal(readDocument(path.join(ROOT,diagnostic)).url,'data:[REDACTED]');
  assert.deepEqual(result.results[0].evidence_files,attempt.evidence);
  assert.equal(new Set(attempt.evidence).size,5);
  for(const ref of attempt.evidence) assert.ok(fs.existsSync(path.join(ROOT,ref)));
  assert.notEqual(sha256File(path.join(ROOT,attempt.evidence[0])),sha256File(path.join(ROOT,attempt.evidence[2])));
  assert.deepEqual(attempt.actual.step_evidence.map(e=>e.index),[0,1,2,3]);
});

test('report separates selected checks, omitted cases and deferred obligations',()=>{
  const d=input();
  d.task.selection={mode:'ids',case_ids:['A']};
  d.source.cases[0].metadata={first_generation_review:{deferred_checks:[
    {id:'later',origin:'requirement',expected:'终态',reason:'缺初始状态'}]}};
  d.run.results.A={attempts:[{outcome:'PASS',actual:'done',completed_at:'now'}]};
  const report=renderRunReport(d);
  assert.match(report,/1\/2（50%）/);
  assert.match(report,/未选入本轮的用例包括 B/);
  assert.match(report,/未验 终态.*缺初始状态/);
});
