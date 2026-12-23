'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),path=require('node:path'),fs=require('node:fs');
const store=require('../tools/output-store'),migration=require('../tools/output-migrate');
test('automatic document path receives the actual primary title before assets are saved',async()=>{
  const titles=[];
  const packet=await require('../tools/requirement-document').fetchRequirementDocument('https://alidocs.dingtalk.com/i/nodes/OfflineOnly',{
    fetchDingTalk:async()=>({title:'真实需求名称',content:'离线文档'}),
    reserveAssets:title=>{titles.push(title);return undefined;}
  });
  assert.deepEqual(titles,['真实需求名称']);assert.equal(packet.requirement_documents[0].meta.title,titles[0]);
});
test('offline transition: plan, backup, copy, relink, reapply and lossless rollback',t=>{
  assert.ok(store.OUTPUT.includes('output-store-tests'));
  const dir=store.OUTPUT,saved=structuredClone(store.registry()),holding=dir+'-saved-'+Date.now();
  if(fs.existsSync(dir))fs.renameSync(dir,holding);
  t.after(()=>{if(fs.existsSync(dir))fs.renameSync(dir,holding+'-fixture');if(fs.existsSync(holding))fs.renameSync(holding,dir);store.save(saved);});
  const root=path.join(dir,'legacy'),key='TAPD-1166882899001028621';
  const put=(name,body)=>{const file=path.join(root,name);fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,body);return file;};
  const source=put('03-cases/v001/cases.json','{"cases":[]}');
  const report=put('05-report/index.html','<a href="../03-cases/v001/cases.json">PASS</a>');
  store.save({version:1,requirements:{[key]:{key,title:'测试标题',directory:store.rel(root)}},runs:{},tasks:{},moves:[]});
  const {plan}=migration.plan();assert.ok(fs.existsSync(source));
  assert.equal(migration.backup(plan).status,'backed-up');
  const rename=fs.renameSync;
  fs.renameSync=(from,to)=>{
    if(from===dir)throw Object.assign(Error('pinned directory'),{code:'EPERM'});
    return rename(from,to);
  };
  try{assert.equal(migration.apply(plan).status,'applied');}finally{fs.renameSync=rename;}
  assert.equal(migration.apply(plan).status,'applied');
  assert.deepEqual(migration.verify(plan).issues,[]);
  assert.ok(fs.existsSync(store.resolve(source)));assert.match(fs.readFileSync(store.resolve(report),'utf8'),/02-%.*PASS/);
  assert.equal(migration.plan().noop,true);
  assert.equal(migration.rollback(plan).status,'rolled-back');
  assert.equal(fs.readFileSync(report,'utf8'),'<a href="../03-cases/v001/cases.json">PASS</a>');
});
