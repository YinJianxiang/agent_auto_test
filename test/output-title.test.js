'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const store=require('../tools/output-store');
const url='https://www.tapd.cn/tapd_fe/66882899/story/detail/1166882899001029150';
test('watched directory fallback restores a partially moved tree before retry',t=>{
  const link=url.replace(/150$/,'153');
  const item=store.requirement({url:link,title:'TAPD-1029153'});
  const manifest=fs.readFileSync(path.join(item.dir,'manifest.json'));
  const plan=store.titlePlan(link,'恢复检查');
  const rename=fs.renameSync;
  let deny=true;
  t.mock.method(fs,'renameSync',(from,to)=>{
    if (from===item.dir || (deny && from===path.join(item.dir,'manifest.json')))
      throw Object.assign(Error('busy'),{code:'EPERM'});
    return rename(from,to);
  });
  assert.throws(()=>store.promoteTitle(link,'恢复检查'),/busy/);
  assert.deepEqual(fs.readFileSync(path.join(item.dir,'manifest.json')),manifest);
  assert.equal(store.owner(item.dir).directory,item.directory);
  assert.equal(fs.existsSync(path.resolve(store.ROOT,plan.to)),false);
  deny=false;
  assert.equal(store.promoteTitle(link,'恢复检查').directory,plan.to);
});
test('first TAPD title promotes a provisional workflow and preserves old paths',()=>{
  const item=store.requirement({url,title:'TAPD-29150'});
  const file=path.join(store.allocate(store.area(item,'analysis','workflows')),'workflow.json');
  fs.writeFileSync(file,'{"artifacts":{}}');
  const fresh=store.promoteTitle(url,'正式标题');
  assert.match(fresh.directory,/1029150_正式标题$/);
  assert.equal(store.owner(file).key,item.key);
  assert.equal(fs.readFileSync(store.resolve(file),'utf8'),'{"artifacts":{}}');
  assert.equal(store.requirement({url,title:'TAPD-29150'}).title,'正式标题');
  assert.equal(store.promoteTitle(url,'其他名称'),undefined);
});
test('existing evidence needs explicit review, task references survive the move',()=>{
  const link=url.replace(/150$/,'151');
  const item=store.requirement({url:link,title:'TAPD1029151'});
  const file=store.area(item,'cases','task.yaml');
  fs.writeFileSync(file,'original');
  store.register('tasks','task',file);
  assert.equal(store.promoteTitle(link,'任务'),undefined);
  const plan=store.titlePlan(link,'任务');
  assert.throws(()=>store.promoteTitle(link,'任务',{...plan,to:plan.to+'-other'}),/PLAN_STALE/);
  assert.equal(fs.readFileSync(file,'utf8'),'original');
  const fresh=store.promoteTitle(link,'任务',plan);
  assert.equal(store.taskFile('task'),store.area(fresh,'cases','task.yaml'));
  assert.equal(fs.readFileSync(store.resolve(file),'utf8'),'original');
  assert.equal(store.titlePlan(link,'任务'),undefined);
});
test('no overwrite of an unrelated directory and no promotion during a workflow lock',()=>{
  const link=url.replace(/150$/,'152');
  const item=store.requirement({url:link,title:'TAPD-1029152'});
  const target=store.titlePlan(link,'新名称');
  fs.mkdirSync(path.resolve(store.ROOT,target.to));
  assert.equal(store.promoteTitle(link,'新名称'),undefined);
  fs.writeFileSync(store.area(item,'analysis','workflow.json.lock'),'locked');
  assert.equal(store.promoteTitle(link,'正式标题'),undefined);
  assert.equal(store.owner(item.dir).title,item.title);
});
