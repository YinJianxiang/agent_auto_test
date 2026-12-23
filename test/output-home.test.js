'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {pathToFileURL,fileURLToPath}=require('node:url');
const {randomUUID}=require('node:crypto');
const store=require('../tools/output-store');
const report=require('../tools/output-report');
const {chromium}=require('playwright');

// Fail before even reading registry data if this suite is launched outside the isolated test store.
assert.notEqual(store.OUTPUT,path.join(store.ROOT,'output'));
assert.notEqual(store.registryFile,path.join(store.ROOT,'.test-workbench/local/output-registry.json'));
const put=(file,body)=>{fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,typeof body==='string'?body:JSON.stringify(body));return file;};
const read=file=>fs.readFileSync(file,'utf8');
const create=(category,title)=>store.requirement({key:`HOME-${randomUUID()}`,title,category,createdAt:'2026-03-01'});

test('home search, category, recent ordering, links and counts use local data without rebuilding evidence',async t=>{
  const older=create('special','专项旧样本');
  const newer=create('requirement','特殊名称 #&<script>');
  const doc=put(store.area(newer,'docs','v001','document.json'),{});
  const cases=put(store.area(newer,'cases','v002','cases.json'),{cases:[{},{}]});
  put(store.area(newer,'cases','v001','cases.json'),{cases:[{},{},{},{}]});
  put(store.area(newer,'cases','v002','bound.json'),{cases:[{},{}]});
  const log=put(store.area(newer,'runs','20260305_070000_001','index.html'),'RUN');
  put(store.area(newer,'runs','20260305_070000_001','summary.json'),{run_id:'NEW',created_at:'2026-03-04T23:00:00Z',summary:{outcome:'FAIL',counts:{FAIL:1}}});
  const index=put(store.area(newer,'reports','index.html'),'MANUAL EVIDENCE');
  put(store.area(newer,'reports','summary.json'),{updated_at:'2026-03-08T00:00:00Z',groups:[{counts:{PASS:999}},{counts:{PASS:999}}]});
  put(store.area(older,'reports','summary.json'),{updated_at:'2026-03-07T00:00:00Z',runs:[{outcome:'PASS',counts:{PASS:2}}]});
  const registry=read(store.registryFile);
  const home=report.rebuildIndex();
  assert.equal(home,path.join(store.OUTPUT,'index.html'));
  const html=read(home);
  assert.ok(html.indexOf(newer.key)<html.indexOf(older.key));
  assert.ok(!html.includes('#&<script>'));
  assert.equal(read(store.registryFile),registry);
  assert.equal(read(index),'MANUAL EVIDENCE');assert.equal(read(log),'RUN');
  assert.ok(!fs.existsSync(path.join(store.OUTPUT,'index.json')));
  assert.ok(!fs.existsSync(path.join(newer.dir,'index.html')));
  assert.ok(!fs.existsSync(store.area(newer,'cases','index.html')));
  assert.ok(!fs.existsSync(store.area(older,'reports','index.html')));
  assert.equal(read(report.rebuildIndex()),html);
  if(!fs.existsSync(chromium.executablePath()))return t.skip('No local Chromium available for the interaction assertions');
  const browser=await chromium.launch({headless:true});t.after(()=>browser.close());
  const p=await browser.newPage({offline:true});
  await p.goto(pathToFileURL(home).href);
  const q=p.locator('#q'),visible=p.locator('tbody tr:visible');
  await q.fill(newer.key.toLowerCase());assert.equal(await visible.count(),1);
  assert.equal(await visible.locator('td').nth(2).textContent(),'2');
  assert.match(await visible.innerText(),/失败 1/);assert.match(await visible.innerText(),/2026-03-05 07:00:00/);
  assert.match(await visible.innerText(),/2026-03-08 08:00:00/);
  const links=await visible.locator('a').evaluateAll(nodes=>nodes.map(x=>x.href));
  assert.deepEqual(links.map(href=>fileURLToPath(href)),[doc,cases,log,index]);
  await q.fill('特殊名称');assert.equal(await visible.count(),1);
  await p.selectOption('#category','special');assert.equal(await visible.count(),0);assert.ok(await p.locator('#empty').isVisible());
  await q.fill(older.key);assert.equal(await visible.count(),1);
  await p.getByRole('button',{name:'重置'}).click();assert.ok(await visible.count()>=2);
});

test('legacy areas, malformed metadata and unregistered material do not overwrite historical reports',()=>{
  const name='legacy-'+randomUUID(),dir=path.join(store.OUTPUT,name),item={key:name,directory:store.rel(dir),title:'旧报告'};
  const file=put(path.join(dir,'05-report/index.html'),'legacy report');
  const summary=put(path.join(dir,'05-report/summary.json'),'broken');
  const root=put(path.join(dir,'index.html'),'legacy entry');
  const state=store.registry();state.requirements[name]=item;store.save(state);
  const orphan='99-'+randomUUID();put(path.join(store.OUTPUT,store.categories.archive,orphan,'manifest.json'),{title:'归档证据',key:orphan});
  const home=report.rebuildRequirement(item);
  assert.equal(read(root),'legacy entry');assert.equal(read(file),'legacy report');assert.equal(read(summary),'broken');
  assert.ok(read(home).includes(name+'/05-report/index.html'));assert.ok(read(home).includes(orphan));
  assert.ok(!fs.existsSync(path.join(dir,'04-测试报告')));
});

test('a completed attempt cannot be rewritten by another render, even when the caller supplies changed data',()=>{
  const item=create('special','原始执行证据'),run=store.area(item,'runs','R1','run.yaml');
  const c={case_id:'TC-1',title:'保留结果'},a={attempt_id:'A',outcome:'FAIL',completed_at:'2026-03-01T03:00:00Z'};
  const target=report.renderAttempt(run,c,a,1),dir=path.dirname(target);
  const files=[target,path.join(dir,'result.json'),path.join(dir,'execution.md')],snapshot=files.map(read);
  report.renderAttempt(run,c,{...a,outcome:'PASS'},1);
  assert.throws(()=>report.renderAttempt(run,c,{...a,attempt_id:'B'},1),/OUTPUT_ATTEMPT_CONFLICT/);
  assert.deepEqual(files.map(read),snapshot);
});

test('requirement rollup preserves manifest, original sources and historical subtrees, and uses modern links',()=>{
  const item=create('data','报告新路径'),manifest=path.join(item.dir,'manifest.json'),snapshot=read(manifest);
  const id=randomUUID(),folder=store.area(item,'runs','20260302_033000_001');
  store.register('runs',id,put(path.join(folder,'run.yaml'),'original'));
  put(path.join(folder,'summary.json'),{run_id:id,created_at:'2026-03-01T19:30:00Z',summary:{outcome:'PASS',counts:{PASS:1}}});
  put(path.join(folder,'index.html'),'original run');
  const history=put(store.area(item,'cases','history','v001','cases.json'),{cases:[{case_id:'legacy'}]});
  const source=put(store.area(item,'cases','v001','cases.json'),{cases:[{case_id:'C1'}]});
  put(store.area(item,'analysis','tool-calls','index.html'),'tools');
  report.rebuildRequirement(item);report.rebuildRequirement(item);
  const body=read(store.area(item,'reports','index.html'));
  assert.ok(body.includes(encodeURIComponent('02-测试用例')+'/index.html'));
  assert.ok(body.includes(encodeURIComponent('工作流资料')+'/tool-calls/index.html'));
  assert.ok(body.includes(encodeURIComponent('03-执行记录')+'/20260302_033000_001/index.html'));
  assert.equal(read(path.join(folder,'index.html')),'original run');
  assert.equal(read(manifest),snapshot);assert.ok(!fs.existsSync(path.join(item.dir,'index.html')));
  assert.ok(!fs.existsSync(history+'.html'));assert.ok(fs.existsSync(source+'.html'));
});
