'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {randomUUID}=require('node:crypto');
const store=require('../tools/output-store');
const report=require('../tools/output-report');
assert.notEqual(store.OUTPUT,path.join(store.ROOT,'output'));
assert.notEqual(store.registryFile,path.join(store.ROOT,'.test-workbench/local/output-registry.json'));
const read=file=>fs.readFileSync(file,'utf8');
function put(file,value) {
  fs.mkdirSync(path.dirname(file),{recursive:true});
  fs.writeFileSync(file,typeof value==='string'?value:JSON.stringify(value));
  return file;
}
function row(item) {
  return read(report.rebuildIndex()).match(/<tr data-category=[\s\S]*?<\/tr>/g).find(r=>r.includes(item.key));
}

test('flat legacy result outranks stale aggregate, with separate update and execution dates',()=>{
  const item=store.requirement({key:randomUUID(),title:'旧轮次',aliases:['1234567']});
  const id=randomUUID(),summary=put(store.area(item,'runs','legacy','summary.json'),{
    run_id:id,finished_at:'2026-04-03 12:33:22',outcome:'FAIL',counts:{FAIL:3}
  });
  put(store.area(item,'runs','legacy','report.md'),'original');
  put(store.area(item,'reports','summary.json'),{runs:[{run_id:id,updated_at:'2026-05-03T00:00:00Z',outcome:'PASS',counts:{PASS:8}}]});
  const snapshot=read(summary),html=row(item);
  assert.match(html,/1234567/);
  assert.match(html,/失败 3/);
  assert.doesNotMatch(html,/通过 8/);
  assert.match(html,/2026-04-03 12:33:22/);
  assert.match(html,/2026-05-03 08:00:00/);
  assert.match(html,/legacy\/report.md/);
  assert.equal(read(summary),snapshot);
});

test('an export date alone is not an execution date and a newer aggregate never links to an older run',()=>{
  const item=store.requirement({key:randomUUID(),title:'时间缺失'});
  put(store.area(item,'runs','20260508_000000_001','summary.json'),{run_id:'old',updated_at:'2026-05-08T00:00:00Z'});
  assert.match(row(item),/<td>—<\/td><td>2026-05-08 08:00:00/);
  put(store.area(item,'reports','summary.json'),{runs:[{run_id:'different',started_at:'2026-05-05T19:00:00Z',outcome:'BLOCKED'}]});
  const html=row(item);
  assert.match(html,/阻塞/);
  assert.match(html,/2026-05-06 03:00:00/);
  assert.doesNotMatch(html,/20260508_000000_001/);
});

test('a registered legacy summary without a case link remains visible and unchanged',()=>{
  const item=store.requirement({key:randomUUID(),title:'旧报告兼容'}),id=randomUUID();
  const dir=store.area(item,'runs','legacy');
  store.register('runs',id,put(path.join(dir,'run.yaml'),'original'));
  const file=put(path.join(dir,'summary.json'),'\uFEFF'+JSON.stringify({run_id:id,cases:[{case_id:'C'}],outcome:'FAIL',counts:{FAIL:1}}));
  const state=put(path.join(dir,'state.json'),{group:'G',cases:[{case_id:'C',status:'FAIL',latest:{source:id}}]});
  put(path.join(dir,'current-report.json'),{state_file:store.rel(state)});
  const before=read(file);
  report.rebuildRequirement(item);
  const html=read(store.area(item,'reports','index.html'));
  assert.match(html,/无对应执行过程/);
  assert.match(html,/失败 1/);
  assert.equal(read(file),before);
});
