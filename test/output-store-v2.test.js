'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path'), fs = require('node:fs'), crypto = require('node:crypto');
const store = require('../tools/output-store');
const createdAt = '2026-11-30T16:00:00Z';
const key = 'TAPD-1166882899001028621';
const url = 'https://www.tapd.cn/66882899/prong/stories/view/1166882899001028621';
const ding = 'https://alidocs.dingtalk.com/i/nodes/Ab_C-x';
function isolated(t) {
  const root=path.join(store.ROOT,'.test-workbench','output-store-tests')+path.sep;
  assert.ok(store.registryFile.startsWith(root) && store.OUTPUT.startsWith(root),'only run against node --test sandbox');
  const saved=structuredClone(store.registry());
  t.after(()=>store.save(saved));
  store.save({version:1,requirements:{},tasks:{},runs:{},moves:[]});
  return path.join(path.dirname(store.OUTPUT),crypto.randomUUID());
}
function put(file,value) { fs.mkdirSync(path.dirname(file),{recursive:true}); fs.writeFileSync(file,value); }
test('pure plan: Shanghai month, short TAPD display, DingTalk full identity, paths and collisions',()=>{
  const input={url,title:'TAPD-1028621_需求名称',createdAt};
  const a=store.planItem(input),occupied=new Set([a.directory]);
  assert.equal(a.key,key);
  assert.equal(a.directory,'output/01-需求测试/2026-12/1028621_需求名称');
  assert.equal(store.planItem(input,occupied).directory,a.directory+'_2');
  assert.equal(occupied.size,1);
  assert.equal(store.identity('https://tapd.cn/66882899/story/detail/1028621'),key);
  assert.equal(store.identity('https://example.com/stories/view/1166882899001028621'),null);
  const d=store.planItem({url:ding,title:'周报',createdAt});
  assert.equal(d.key,'DING-Ab_C-x');
  assert.equal(d.directory,'output/01-需求测试/2026-12/周报');
  assert.equal(store.planItem({key:'SP',category:'special',title:'AI问数评测',createdAt}).directory,'output/02-专项测试/AI问数评测');
  assert.throws(()=>store.planItem({category:'other'}),/CATEGORY/);
  assert.throws(()=>store.planItem({createdAt:'no date'}),/DATE/);
  assert.equal(store.safe('CON.'),'_CON');
  assert.ok(!/[<>:"/\\|?*]|[. ]$/.test(store.safe('abc<>:"/\\|?* . ')));
  assert.ok(store.safe('😀'.repeat(66)).isWellFormed());
});
test('registration installs four areas, reuses explicit source aliases across months, preserves report manifest fields',t=>{
  isolated(t);
  const a=store.requirement({url,title:'需求名称',aliases:[ding],createdAt});
  assert.deepEqual(fs.readdirSync(a.dir).sort(),['01-需求文档','02-测试用例','03-执行记录','04-测试报告','manifest.json']);
  assert.equal(store.area(a,'analysis','workflows'),path.join(a.dir,'01-需求文档','工作流资料','workflows'));
  assert.equal(store.area(a.dir,'reports'),store.area(a.directory,'reports'));
  assert.throws(()=>store.area(a,'cases','../outside'),/ESCAPE/);
  const file=path.join(a.dir,'manifest.json'),json=JSON.parse(fs.readFileSync(file));
  assert.equal(json.key,key);assert.equal(json.dir,undefined);
  put(file,JSON.stringify({...json,runs:[{run_id:'x'}]}));
  const b=store.requirement({url:ding,title:'改名',createdAt:'2027-01-01'});
  assert.equal(b.dir,a.dir);assert.equal(b.month,'2026-12');assert.equal(b.key,key);
  assert.deepEqual(JSON.parse(fs.readFileSync(file)).runs,[{run_id:'x'}]);
  const other=store.requirement({key:'DING-other',title:'需求名称',createdAt});
  assert.notEqual(other.dir,a.dir);
  assert.throws(()=>store.requirement({key,aliases:[other.key]}),/AMBIGUOUS/);
});
test('title alone never links; disk collisions, explicit categories and internal tests are isolated',t=>{
  isolated(t);
  const one=store.requirement({title:'重复名称',createdAt}),two=store.requirement({title:'重复名称',createdAt});
  assert.notEqual(one.key,two.key);assert.notEqual(one.dir,two.dir);
  const existing=path.join(store.OUTPUT,store.categories.special,'无注册历史');
  put(path.join(existing,'example'),'original');
  const a=store.requirement({key:'LOCAL-A',title:'无注册历史',category:'special'});
  assert.notEqual(a.dir,existing);
  const local=store.requirement({key:'LOCAL-X',category:'internal',title:'框架样例'});
  assert.ok(!store.registry().requirements[local.key]);
  assert.equal(store.owner(local.dir).key,local.key);
  assert.equal(store.internalSource(store.area(local,'cases')),true);
  assert.equal(store.requirement({key:'LOCAL-layout-xyz',title:'目录版本隔离自测'}).category,'internal');
  for (const dir of ['spec-tests','v4-lifecycle-x','acceptance-test-x']) {
    assert.equal(store.internalSource(path.join(store.ROOT,'.test-workbench',dir,'sample.json')),true);
  }
  assert.equal(store.internalSource('output/02-专项测试/business-smoke/source.json'),false);
  assert.throws(()=>store.materialize({...a,directory:'../outside'}),/INVALID/);
});
test('task, run and source lookup follow longest-prefix moves and invert every historical hop',t=>{
  const root=isolated(t),file=(...segments)=>path.join(root,...segments);
  const item=store.requirement({key:'LOCAL-chain',title:'链式引用'});
  const start=file('old'),middle=file('first'),target=store.area(item,'cases','v002');
  const state=store.registry();
  state.moves=[{from:store.rel(start),to:store.rel(file('wrong'))},
    {from:store.rel(path.join(start,'version')),to:store.rel(middle)},
    {from:store.rel(middle),to:store.rel(target)}];
  state.tasks.T=store.rel(path.join(middle,'task.yaml'));
  state.runs.R=store.rel(path.join(start,'version','run.yaml'));
  store.save(state);
  const source=path.join(target,'case.md');put(source,'source');
  assert.equal(store.resolve(file('old','version','case.md')),source);
  assert.equal(store.resolve(file('old','version2','case.md')),file('wrong','version2','case.md'));
  assert.equal(store.owner(file('old','version','case.md')).key,item.key);
  assert.equal(store.originalDirectory(target),file('old','version'));
  assert.equal(store.taskFile('T'),path.join(target,'task.yaml'));
  assert.equal(store.runFile('R'),path.join(target,'run.yaml'));
  const sha256=crypto.createHash('sha256').update('source').digest('hex');
  put(path.join(path.dirname(store.registryFile),'output-migration','plan.json'),JSON.stringify({entries:[{to:store.rel(middle),files:[{path:'case.md',sha256}]}]}));
  assert.equal(store.archivedSource('sha256:'+sha256),source);
  put(source,'changed');assert.equal(store.archivedSource(sha256),undefined);
  const next=store.registry();next.moves.push({from:store.rel(target),to:store.rel(middle)});store.save(next);
  assert.throws(()=>store.resolve(source),/CYCLE/);
});
test('legacy roots and file-only move chains support original relative references',t=>{
  const root=isolated(t),old=path.join(root,'legacy');
  put(path.join(old,'03-cases','v001','a.json'),'{}');
  assert.equal(store.area(old,'cases'),path.join(old,'03-cases'));
  const item=store.requirement({key:'LOCAL-file',title:'归档样例'}),file=store.area(item,'docs','history','new.json');
  const state=store.registry(),first=path.join(root,'a','old.json'),step=path.join(root,'b','old.json');
  state.moves=[{from:store.rel(first),to:store.rel(step)},{from:store.rel(step),to:store.rel(file)}];store.save(state);
  put(file,'{}');assert.equal(store.originalDirectory(path.dirname(file)),path.dirname(first));
  const task={case_source:{ref:store.rel(store.area(item,'cases','v001','cases.json'))},title:'sample',test_task_id:'T'};
  assert.equal(store.taskDirectory(task),store.area(item,'analysis','tasks','T'));
  assert.equal(store.runDirectory(task,'R',new Date(createdAt)),store.area(item,'runs','20261201_000000_001'));
});
