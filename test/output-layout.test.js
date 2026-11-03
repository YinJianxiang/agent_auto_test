'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),{randomUUID}=require('node:crypto');
const store=require('../tools/output-store'),report=require('../tools/output-report');
const {writeDocument,readDocument}=require('../tools/common');
test('source identity handles TAPD plural routes and quoted DingTalk URLs',()=>{
  assert.equal(store.identity('https://www.tapd.cn/66882899/prong/stories/view/1166882899001026250'),'TAPD-1166882899001026250');
  assert.equal(store.identity('"https://alidocs.dingtalk.com/i/nodes/a9E05BDR"'),'DING-a9E05BDR');
  assert.equal(store.identity('https://example.com/a'),null);
});
test('attempt reports retain every try, separate incomplete steps and escape source HTML',()=>{
  const dir=path.join(store.ROOT,'.test-workbench/output-layout-tests',randomUUID()),file=path.join(dir,'run.yaml');
  const c={case_id:'TC-001',title:'检查<script>',expected:'两条',preconditions:['隔离数据'],actions:[{action:'goto',url:'data:text/html,test'},{action:'expect-text',text:'两条'}]};
  const attempt={attempt_id:'A',outcome:'FAIL',started_at:'2026-11-03T01:00:00Z',completed_at:'2026-11-03T01:00:01Z',actual:{message:'<script>alert(1)</script>',failed_step:1,action_results:[{index:0,action:'goto'}]},evidence:[]};
  const target=report.renderAttempt(file,c,attempt,1),body=fs.readFileSync(target,'utf8');
  assert.match(body,/原始逐步时间记录缺失/);assert.match(body,/第 2 步.*失败/);assert.doesNotMatch(body,/<script>alert/);
  assert.match(fs.readFileSync(path.join(path.dirname(target),'execution.md'),'utf8'),/第 1 步 goto — 已完成/);
  assert.equal(readDocument(path.join(path.dirname(target),'result.json')).attempt.attempt_id,'A');
  const second=report.renderAttempt(file,c,{...attempt,attempt_id:'B',outcome:'PASS'},2);
  assert.notEqual(second,target);assert.ok(fs.existsSync(target));
});
test('live steps survive interruption and report evidence links cannot leave the project',()=>{
  const dir=path.join(store.ROOT,'.test-workbench/output-layout-tests',randomUUID()),file=path.join(dir,'run.yaml');
  const c={case_id:'TC-002',title:'中断',actions:[{action:'fill',value:'sample'}]};
  writeDocument(file,{schema_version:1,run_id:'R',test_task_id:'T',test_task_revision:'sha256:'+'a'.repeat(64),run_kind:'initial',status:'running',results:{'TC-002':{attempts:[{attempt_id:'A',outcome:'NO_DATA',evidence_mode:'live'}]}}});
  report.step(file,c,'A',0,{phase:'started',action:'fill'});
  const log=path.join(report.attemptDir(file,c,1),'steps.jsonl'),event=JSON.parse(fs.readFileSync(log,'utf8'));
  assert.equal(event.phase,'started');assert.equal(event.index,1);assert.ok(event.at);
  const target=report.renderAttempt(file,c,{attempt_id:'A',outcome:'NO_DATA',actual:null},1);
  assert.match(fs.readFileSync(target,'utf8'),/已开始，未确认完成/);
  assert.doesNotMatch(report.link(target,'C:/Windows/System32/cmd.exe','外部'),/href=/);
});
test('physical migration preserves hashes and old references, resumes and rolls back',()=>{
  const migration=require('../tools/output-migrate'),{sha256File}=require('../tools/common');
  const saved=JSON.parse(JSON.stringify(store.registry()));
  const dir=path.join(store.ROOT,'.test-workbench/output-layout-tests',randomUUID()),from=path.join(dir,'original'),to=path.join(dir,'destination');
  fs.mkdirSync(from,{recursive:true});fs.writeFileSync(path.join(from,'source.md'),'历史原文，不改写\n');
  const expected=sha256File(path.join(from,'source.md')),planFile=path.join(dir,'plan.json');
  writeDocument(planFile,{version:1,stats:{files:1},entries:[{from:store.rel(from),to:store.rel(to),files:[{path:'source.md',sha256:expected}]}]});
  try {
    migration.apply(planFile);assert.ok(!fs.existsSync(from));assert.ok(fs.existsSync(path.join(to,'source.md')));
    assert.equal(sha256File(path.join(from,'source.md')),expected);assert.equal(migration.verify(planFile).issues.length,0);
    migration.apply(planFile);assert.equal(migration.rollback(planFile).status,'rolled-back');
    assert.ok(fs.existsSync(path.join(from,'source.md')));assert.ok(!fs.existsSync(to));
  } finally {store.save(saved);}
});
test('new workflows reserve separate requirement and case versions for the same requirement',()=>{
  const saved=JSON.parse(JSON.stringify(store.registry())),key='LOCAL-layout-'+randomUUID();let item;
  try {
    item=store.requirement({key,title:'目录版本隔离自测'});
    const flow=require('../tools/agent-workflow'),base=path.join(item.dir,'02-analysis/workflows');
    const first=path.join(store.allocate(base),'workflow.json'),second=path.join(store.allocate(base),'workflow.json');
    flow.initWorkflow(first,{url:'https://example.test/requirement'});flow.initWorkflow(second,{url:'https://example.test/requirement'});
    const a=readDocument(first).output_layout,b=readDocument(second).output_layout;
    assert.notEqual(a.requirement_snapshot,b.requirement_snapshot);assert.notEqual(a.case_version,b.case_version);
    assert.match(a.case_version,/v001$/);assert.match(b.case_version,/v002$/);
    writeDocument(path.join(a.case_version,'cases.json'),{cases:[{case_id:'ORIGINAL'}]});
    assert.ok(!fs.existsSync(path.join(b.case_version,'cases.json')));
    assert.equal(readDocument(path.join(a.case_version,'cases.json')).cases[0].case_id,'ORIGINAL');
  } finally {
    store.save(saved);
    if(item&&fs.existsSync(item.dir)){const target=store.inside(path.join(store.ROOT,'.test-workbench/output-layout-tests',key));fs.mkdirSync(path.dirname(target),{recursive:true});fs.renameSync(store.inside(item.dir),target);}
  }
});
