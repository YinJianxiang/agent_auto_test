'use strict';

const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {index,validate}=require('../tools/knowledge');
const {annotations,route}=require('../tools/knowledge/scope');

function fixture(t) {
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'aat-pins-'));
  t.after(()=>{
    assert.equal(path.dirname(root),path.resolve(os.tmpdir()));
    assert.match(path.basename(root),/^aat-pins-\w{6}$/);
    fs.rmSync(root,{recursive:true,force:true});
  });
  function put(file,body=fs.readFileSync(path.resolve(__dirname,'..',file),'utf8')) {
    const target=path.join(root,file);
    fs.mkdirSync(path.dirname(target),{recursive:true});
    fs.writeFileSync(target,body);
    return target;
  }
  return {root,put};
}

const age='docs/business-knowledge/dashboards/bytedance/client-dashboard-age.md';
test('existing pins preserve evidence status, including the two unconfirmed sources',t=>{
  const {root,put}=fixture(t);
  for (const [file,meta] of Object.entries(annotations)) if (meta.reviewHash) put(file);
  const db=index({root});
  const {rules,issues}=validate(root,db);
  assert.equal(rules.confirmed,3);
  assert.equal(rules['review-required'],2);
  assert.ok(!issues.some(i=>i.kind==='review-changed'));
  assert.ok(db.rows.every(r=>r.confirmed===(r.module==='dashboard')));
  const original=fs.readFileSync(path.join(root,age),'utf8');
  put(age,original+'\n正文变化');
  const row=index({root}).rows.find(r=>r.path===age);
  assert.equal(row.reviewChanged,true);
  assert.equal(row.status,'review-required');
});

test('a warm index rejects in-process changes to claims, source, scope and exclusions',t=>{
  const {root,put}=fixture(t);
  put(age);
  const original=annotations[age];
  t.after(()=>{annotations[age]=original;});
  const before=index({root});
  assert.equal(before.rows[0].claim.value,8);
  assert.equal(before.rows[0].status,'confirmed');
  assert.equal(index({root}).changed,0);
  for (const edit of [a=>a.claim.value=999,a=>a.source='改动来源',a=>a.media=['gdt'],
    a=>a.excludeMedia=['gdt'],a=>a.exclude=['例外'],a=>a.objects=['对象'],a=>a.lines=[]]) {
    annotations[age]=structuredClone(original);
    edit(annotations[age]);
    const after=index({root});
    assert.notEqual(after.schema,before.schema);
    assert.notEqual(after.version,before.version);
    assert.notEqual(after.rows[0].version,before.rows[0].version);
    assert.equal(after.rows[0].confirmed,false);
    assert.equal(after.rows[0].reviewChanged,true);
    assert.equal(after.rows[0].status,'review-required');
    assert.equal(index({root}).rows[0].status,'review-required');
  }
  annotations[age]=original;
  assert.equal(index({root}).version,before.version);
});

test('renaming or moving identical Markdown with an explicit id invalidates row versions',t=>{
  const {root,put}=fixture(t);
  const body='# 示例\n<!-- knowledge: {"id":"fixed"} -->';
  const initial='docs/business-knowledge/control/example.md';
  put(initial,body);
  let db=index({root});
  for (const file of ['docs/business-knowledge/control/renamed.md','docs/business-knowledge/dashboards/renamed.md']) {
    const previous=db.rows[0];
    const source=path.resolve(root,previous.path);
    assert.ok(source.startsWith(root+path.sep));
    const target=path.resolve(root,file);
    assert.ok(target.startsWith(root+path.sep));
    fs.mkdirSync(path.dirname(target),{recursive:true});
    fs.renameSync(source,target);
    const next=index({root});
    assert.equal(next.rows[0].id,'fixed');
    assert.equal(next.rows[0].path,file);
    assert.notEqual(next.rows[0].version,previous.version);
    assert.notEqual(next.version,db.version);
    assert.equal(next.removed,1);
    db=next;
  }
});

test('routing uses specific AI vocabulary without guessing negation, and keeps R3 ownership',()=>{
  assert.deepEqual(route('非AI业务：头条批创').modules,['batch-creation']);
  assert.deepEqual(route('AI').modules,[]);
  assert.deepEqual(route('AI问数与看板对账').modules,['dashboard','ai']);
  assert.deepEqual(route('不涉及AI评测').modules,['ai']);
  assert.deepEqual(route('看板入口R3素材起量').modules,['batch-creation']);
});
