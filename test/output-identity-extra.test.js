'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const store=require('../tools/output-store');
const url='https://www.tapd.cn/tapd_fe/12345678/prong/stories/view/829';
const ding='https://alidocs.dingtalk.com/i/nodes/Long_Doc-id';
const key='TAPD-1112345678000000829';
function isolated(t) {
  const root=path.join(store.ROOT,'.test-workbench','output-store-tests')+path.sep;
  assert.ok(store.OUTPUT.startsWith(root) && store.registryFile.startsWith(root));
  const saved=structuredClone(store.registry());
  t.after(()=>store.save(saved));
  store.save({version:1,requirements:{},tasks:{},runs:{},moves:[]});
}

test('short number is display-only; TAPD workspace and exact source parameters control identity',t=>{
  isolated(t);
  assert.equal(store.identity(url),key);
  assert.equal(store.identity('https://tapd.cn/12345678/list?dialog_preview_id=story_829'),key);
  assert.equal(store.identity('https://tapd.cn/12345678/list?not_story_id=829'),null);
  assert.equal(store.identity('https://tapd.cn/list?story_id=829'),null);
  const input={key:'TAPD-829',title:'TAPD-829_投放'};
  const a=store.requirement({...input,url});
  const b=store.requirement({...input,url:url.replace('12345678','12345679')});
  assert.equal(a.key,key);
  assert.equal(path.basename(a.dir),'829_投放');
  assert.equal(path.basename(b.dir),'829_投放_2');
  const unknown=store.requirement(input);
  assert.notEqual(unknown.dir,a.dir);
  assert.notEqual(store.requirement(input).dir,unknown.dir);
});

test('cross-month aliases retain source URLs, original month and append-only versions',t=>{
  isolated(t);
  const a=store.requirement({url,aliases:[ding],title:'跨月',createdAt:'2026-12-31T15:59:59Z'});
  const cases=store.area(a,'cases');
  fs.mkdirSync(path.join(cases,'v012'));
  fs.mkdirSync(path.join(cases,'v999-not-a-version'));
  const b=store.requirement({url:ding,title:'修订',createdAt:'2026-12-31T16:00:00Z'});
  assert.equal(a.dir,b.dir);
  assert.equal(b.month,'2026-12');
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(b.dir,'manifest.json'))).sourceUrls,[url,ding]);
  assert.equal(store.allocate(store.area(b,'cases'),'v'),path.join(cases,'v013'));
  const task={case_source:{ref:store.rel(cases)},test_task_id:'T'};
  fs.mkdirSync(store.area(a,'runs','20270101_000000_003'));
  assert.equal(store.runDirectory(task,'R',new Date('2026-12-31T16:00:00Z')),store.area(a,'runs','20270101_000000_004'));
  assert.throws(()=>store.allocate(cases,'../'),/PREFIX_INVALID/);
  assert.equal(store.resolve(path.join(a.dir,'02-analysis','new.json')),store.area(a,'analysis','new.json'));
});

test('contradictory full IDs cannot attach to an existing shared document',t=>{
  isolated(t);
  store.requirement({url,aliases:[ding],title:'关联校验'});
  const before=fs.readFileSync(store.registryFile,'utf8');
  const other=url.replace('829','830');
  assert.throws(()=>store.requirement({url:other,aliases:[ding]}),/ASSOCIATION_AMBIGUOUS/);
  assert.throws(()=>store.planItem({key,url:other}),/ASSOCIATION_AMBIGUOUS/);
  assert.equal(fs.readFileSync(store.registryFile,'utf8'),before);
});

test('display names omit source URLs, prefixes and node IDs, even after truncation and collisions',()=>{
  const name=input=>path.posix.basename(store.planItem(input).directory);
  assert.equal(name({url:ding,title:ding}),'未命名需求');
  assert.equal(name({url:ding,title:'DING-Long_Doc-id_销售需求'}),'销售需求');
  assert.equal(name({key:'LOCAL-1234'}),'未命名需求');
  assert.equal(name({url,title:url}),'829_未命名需求');
  const item={url:ding,title:'A:?'+ '🔍'.repeat(100)};
  const first=store.planItem(item),second=store.planItem(item,new Set([first.directory.toLowerCase()]));
  assert.equal(second.directory,first.directory+'_2');
  assert.ok(name(item).length<=40 && name(item).isWellFormed());
  assert.equal(store.safe('CON .txt'),'_CON .txt');
});
