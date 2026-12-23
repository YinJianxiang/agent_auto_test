'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {context,forWorkflow}=require('../tools/knowledge/context');
const {hash,index,validate}=require('../tools/knowledge');

test('business routing respects scope, trigger chain and unavailable dimensions',()=>{
  const ks=context({query:'快手素材管控'});
  assert.deepEqual(ks.skills.map(x=>x.name),['control-testing']);
  assert.ok(ks.gaps.some(x=>x.includes('素材管控')));
  assert.ok(ks.items.some(x=>x.id==='tool:kuaishou-control-trigger'));
  assert.ok(ks.items.some(x=>x.path.endsWith('datacontrol-kuaishou.md')));
  assert.ok(ks.items.every(x=>!x.media.includes('bytedance')));
  const tt=context({query:'头条广告管控'});
  assert.ok(tt.items.some(x=>x.id==='tool:bytedance-control-trigger'));
  assert.ok(tt.items.every(x=>!x.media.includes('kuaishou')));
  const auto=context({query:'配置自动执行任务，暂停删除'});
  assert.ok(auto.items.some(x=>x.path.endsWith('/auto-pause-delete.md')));
  assert.ok(auto.items.every(x=>!x.id.includes('control-trigger') && !x.path.includes('datacontrol')));
  assert.ok(context({query:'快手管控',line:'cltmain'}).items.every(x=>!x.lines.includes('syhplay')));
  assert.ok(context({query:'头条看板关键行为指标'}).items.every(x=>!x.path.includes('client-key-behavior')));
  assert.equal(context({query:'看板关键行为指标'}).items.find(x=>x.path.endsWith('client-key-behavior-metrics.md')).status,'confirmed');
});

test('design returns original business references; no false ownership by control names',()=>{
  for (const [query,module,suffix] of [
    ['看板入口R3素材起量','batch-creation','r3-material-boost.md'],
    ['头条外采素材审核','material','material-review.md'],
    ['APP资产导入','asset','client-app-import.md'],
    ['客户端免费短剧看板关键行为率','dashboard','client-key-behavior-metrics.md'],
    ['AI问数','ai','ask-number.md'],
  ]) {
    const p=context({query,stage:'design'});
    assert.deepEqual(p.skills.map(x=>x.name),[module+'-testing']);
    assert.ok(p.items.some(x=>x.path.endsWith(suffix)),query);
    assert.ok(p.items.some(x=>x.type==='template'));
    assert.ok(p.items.length<=6);
  }
  const none=context({query:'仓库冷链温度计校准周期'});
  assert.deepEqual(none.items,[]);
  assert.ok(none.gaps.length);
});

function fixture(t) {
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'aat-index-'));
  t.after(()=>{
    assert.equal(path.dirname(root),path.resolve(os.tmpdir()));
    assert.match(path.basename(root),/^aat-index-\w{6}$/);
    fs.rmSync(root,{recursive:true,force:true});
  });
  function put(file,content) {
    const name=path.join(root,file);
    fs.mkdirSync(path.dirname(name),{recursive:true});
    fs.writeFileSync(name,content);
    return name;
  }
  return {root,put};
}
test('conflict, expiry, unsafe lines, orphan, broken link and stale source are visible without publishing',t=>{
  const {root,put}=fixture(t);
  for (const [id,value,expires] of [['a',1],['b',2],['c',1,'2001-01-01']]) {
    const meta={id,claim:{key:'demo',value},expires};
    put(`docs/business-knowledge/control/${id}.md`,`# 管控\n<!-- knowledge: ${JSON.stringify(meta)} -->\n`);
  }
  put('docs/business-knowledge/control/d.md','# 管控\n<!-- knowledge: {"verified":"2001-01-01"} -->\npassword=FAKEONLY\n[missing](absent.md)');
  const p=context({root,query:'管控'});
  assert.deepEqual(p.items.map(i=>i.id),['docs/business-knowledge/control/d.md']);
  assert.ok(!JSON.stringify(p).includes('FAKEONLY'));
  assert.ok(p.warnings.includes('expired: c') && p.warnings.includes('conflict: a'));
  const kinds=validate(root,index({root})).issues.map(i=>i.kind);
  for (const k of ['sensitive','stale','broken-reference','orphan','conflict','expired']) assert.ok(kinds.includes(k));
});
test('incremental cache respects additions, removals, edits and unrelated scope; evidence pins are mandatory',t=>{
  const {root,put}=fixture(t);
  const doc='docs/business-knowledge/control/demo.md';
  put(doc,'# 管控基础');
  const query={root,query:'管控',stage:'design'};
  const original=context(query);
  assert.equal(index({root}).changed,0);
  put('docs/business-knowledge/ai/demo.md','# 问数');
  assert.equal(index({root}).changed,1);
  assert.deepEqual(original,context(query));
  const file=put(doc,'# 管控更新');
  assert.notEqual(original.version,context(query).version);
  assert.equal(path.resolve(root,doc),file);
  fs.unlinkSync(file);
  assert.equal(index({root}).removed,1);
  assert.equal(context(query).items.length,0);
  const body=JSON.stringify({requirement_documents:[{title:'快手管控',content:'看板小时指标'}]});
  const evidence={file:put('evidence.json',body),sha256:hash(body)};
  const workflow={goal:'核对',artifacts:{evidence}};
  const pack=forWorkflow(workflow,'design',{root});
  assert.deepEqual(pack.scope.modules,['control','dashboard']);
  assert.ok(!JSON.stringify(pack).includes('看板小时指标'));
  evidence.sha256='wrong';
  assert.throws(()=>forWorkflow(workflow,'design',{root}),/digest mismatch/);
});

test('workflow routes the entire verified document locally, including terms after the first 80',t=>{
  const {put}=fixture(t);
  const filler=Array.from({length:1900},(_,i)=>String.fromCharCode(0x5000+i)).join('');
  const body=JSON.stringify({requirement_documents:[{title:'头条管控',content:filler+'。快手批创；素材上传。'}]});
  const evidence={file:put('long.json',body),sha256:hash(body)};
  const p=forWorkflow({artifacts:{evidence}},'design');
  assert.deepEqual(p.scope.modules,['control','batch-creation','material']);
  assert.deepEqual(p.scope.media,['bytedance','kuaishou']);
  assert.ok(p.scope.features.includes('upload'));
  assert.ok(p.items.length<=6 && !JSON.stringify(p).includes(filler.slice(0,20)));
  const {root,put:write}=fixture(t);
  write('docs/business-knowledge/control/a.md','# 管控');
  write('docs/business-knowledge/control/z.md','# 管控特殊标识');
  assert.equal(context({root,query:'管控'+filler+'特殊标识',limit:1}).items[0].title,'管控特殊标识');
});

test('real media coverage distinguishes missing from limited, and respects module-local media',()=>{
  const search=(query,limit)=>context({query,stage:'analysis',limit});
  const batch=search('快手头条批创');
  assert.ok(!batch.gaps.some(g=>/快手|头条/.test(g)));
  assert.ok(batch.items.some(x=>x.path.endsWith('batch-creation/kuaishou.md') && x.status!=='confirmed'));
  assert.ok(search('百度批创').gaps.some(g=>g.includes('百度')));
  assert.ok(batch.items.some(x=>!x.media.length));
  assert.ok(batch.items.filter(x=>x.media.includes('bytedance')).length<=3);
  const both=search('快手头条管控',2);
  assert.deepEqual(both.items.flatMap(x=>x.media).sort(),['bytedance','kuaishou']);
  const one=search('快手头条管控',1);
  assert.equal(one.gaps.length,0);
  assert.ok(one.warnings.some(w=>w.includes('limit')));
  const mixed=search('快手管控和头条批创');
  assert.equal(mixed.gaps.length,0);
  assert.ok(mixed.items.every(x=>!x.path.includes('control/bytedance')));
  const lines=context({stage:'analysis',business_context:{scenarios:[
    {module:'control',media:'bytedance',business_line:['syhplay']},
    {module:'control',media:'kuaishou',business_line:['cltmain']},
  ]}});
  assert.ok(lines.gaps.some(g=>g.includes('快手')));
  assert.ok(lines.items.every(x=>!x.media.includes('kuaishou')));
  const ordinary=context({query:'非AI业务：头条批创',stage:'design'});
  assert.deepEqual(ordinary.scope.modules,['batch-creation']);
  assert.ok(ordinary.items.some(x=>x.type==='template'));
  const none=search('仓库冷链温度计校准周期');
  assert.equal(none.items.length,0);
  assert.ok(none.gaps.length && !none.blocked);
});

test('batch branches separate paid/free, selector notes and manual/automatic entry points',()=>{
  const pick=query=>context({query,stage:'analysis'}).items;
  for (const [query,doc] of [['快手自动剧单','kuaishou'],['视频号加热订单','platform-differences'],
    ['头条半自动书单发起','creation-flow'],['批创任务状态','task-lifecycle'],['多账户多书籍批创创建数量','creation-rules']]) {
    const items=pick(query);
    assert.ok(items.some(x=>x.path.endsWith('/'+doc+'.md')),query);
    assert.ok(items.every(x=>x.type!=='code'));
  }
  assert.ok(pick('广点通客户端付费短剧批创').every(x=>!x.path.endsWith('/client-gdt-short-drama.md')));
  assert.ok(pick('广点通客户端免费短剧批创').some(x=>x.path.endsWith('/client-gdt-short-drama.md')));
  assert.ok(pick('头条批创素材去重').some(x=>x.path.endsWith('/material-allocation.md')));
  assert.ok(pick('快手批创素材去重').every(x=>!x.media.length||x.media.includes('kuaishou')));
});

test('independent scenarios ignore misleading prose, preserve unknowns and share one budget',()=>{
  const query='快手管控和批创，头条看板';
  const preliminary=context({query,stage:'design'});
  assert.equal(preliminary.mode,'candidate');
  assert.ok(!preliminary.items.some(x=>x.media.length));
  const scenarios=[{id:'ks',module:'control',media:'kuaishou'},
    {id:'batch',module:'batch-creation',media:'kuaishou'},
    {id:'report',module:'dashboard',media:'bytedance'},
    {id:'new',module:'future'}];
  const o={business_context:{scenarios},stage:'design',query:'头条批创',limit:6};
  const p=context(o);
  assert.deepEqual(context(o),p);
  assert.equal(p.mode,'structured');
  assert.ok(!p.gaps.some(g=>g.includes('batch') && g.includes('快手')));
  assert.ok(p.items.some(x=>x.scenarios.includes('batch') && x.path.endsWith('batch-creation/kuaishou.md')));
  assert.ok(p.gaps.some(g=>g.includes('future')));
  assert.ok(p.items.length<=6 && p.items.some(x=>x.scenarios.includes('batch')));
  for(const x of p.items) for(const id of x.scenarios) {
    assert.ok(!x.media.length || x.media.includes(scenarios.find(s=>s.id===id).media));
  }
  const mixed=context({business_context:{scenarios:[...scenarios,{module:'ai'}]},limit:1});
  assert.ok(mixed.skills.some(x=>x.name==='ai-testing'));
  assert.ok(mixed.warnings.some(w=>w.includes('limit')));
  const project=context({stage:'preparation',business_context:{scenarios:[{module:'control',media:'kuaishou',objects:['project']}]}});
  assert.ok(!project.items.some(x=>x.path.endsWith('datacontrol-kuaishou.md')));
  assert.throws(()=>context({business_context:{scenarios:[{actions:['notify'],excluded_actions:['notify']}]}}),/INVALID_BUSINESS_CONTEXT/);
});

test('incremental changes trace only linked rules, dependents and cases',()=>{
  const {revise}=require('../tools/knowledge/scenarios');
  const catalog={documents:[{}],rules:[{id:'C',depends_on:['B']},{id:'B',depends_on:['A']},{id:'A'},{id:'unchanged'}],
    business_context:{scenarios:[{id:'s',module:'control',rule_ids:['A']}]}};
  const update=revise(catalog,[],{reason:'调整范围',evidence_refs:['doc:1'],remove:['s']},
    ['C','unchanged'].map(id=>({case_id:id,metadata:{rule_ids:[id]}})));
  assert.deepEqual(update.impact.case_ids,['C']);
});

test('rule scopes, expiry and edits invalidate only the applicable review and cache',t=>{
  const {root,put}=fixture(t);
  const save=(id,extra={})=>put(`docs/business-knowledge/control/${id}.md`,
    '# 管控\n<!-- knowledge: '+JSON.stringify({id,media:['bytedance'],lines:['cltmain'],features:['datacontrol'],claim:{key:'limit',value:id},...extra})+' -->');
  save('a'); save('b',{media:['kuaishou']}); save('c',{lines:['syhplay']}); save('d',{features:['automatic']});
  const q={root,query:'头条管控',stage:'analysis'};
  assert.equal(validate(root,index({root})).rules.conflict,0);
  const before=context(q);
  save('e');
  assert.equal(validate(root,index({root})).rules.conflict,2);
  assert.ok(context(q).warnings.includes('conflict: a'));
  save('e',{invalid:true});
  assert.ok(context(q).items.some(x=>x.id==='a'));
  save('a',{expires:'2001-01-01'});
  const expired=context(q);
  assert.notEqual(before.version,expired.version);
  assert.ok(expired.warnings.includes('expired: a') && expired.warnings.includes('invalidated: e'));
  const file='docs/business-knowledge/dashboards/hourly-coverage-testing.md';
  const original=fs.readFileSync(path.resolve(__dirname,'..',file),'utf8');
  put(file,original);
  const dashboard={root,query:'看板',stage:'design'};
  assert.equal(context(dashboard).items[0].status,'confirmed');
  put(file,original+'\n变动');
  assert.equal(context(dashboard).items[0].status,'review-required');
});

test('structured object aliases keep Kuaishou and dashboard evidence in scope',()=>{
  const lookup=(module,media,object,query)=>context({stage:'design',limit:50,query,
    business_context:{scenarios:[{module,media,objects:[object]}]}});
  for (const [module,media,query,cn,en,file] of [
    ['batch-creation','kuaishou','快手批创','广告组','ad_group','/kuaishou.md'],
    ['dashboard',undefined,'关键行为','项目','project','/client-key-behavior-metrics.md']
  ]) {
    const pack=lookup(module,media,en,query);
    assert.ok(pack.items.some(i=>i.path.endsWith(file)));
    assert.deepEqual(pack.items,lookup(module,media,cn,query).items);
  }
  assert.ok(!lookup('batch-creation','kuaishou','project','快手批创').items.some(i=>i.path.endsWith('/kuaishou.md')));
  const {validate}=require('../tools/knowledge/scenarios');
  assert.throws(()=>validate({scenarios:[{actions:['发送通知'],excluded_actions:['notify']}]}),/INVALID_BUSINESS_CONTEXT/);
});
