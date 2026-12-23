'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path');
const store = require('../tools/output-store');
const {readDocument, writeDocument, sha256File} = require('../tools/common');

function fixture(t) {
  const sandbox = path.join(store.ROOT,'.test-workbench','output-store-tests') + path.sep;
  assert.ok(store.OUTPUT.startsWith(sandbox) && store.registryFile.startsWith(sandbox));
  const saved = structuredClone(store.registry());
  t.after(() => store.save(saved));
  const item = store.requirement({key:'LOCAL-consumers',title:'兼容路径'});
  const old = (...parts) => path.join(path.dirname(store.OUTPUT),'legacy',...parts);
  const current = (area,...parts) => store.area(item,area,...parts);
  const state = store.registry();
  for (const [folder,area] of Object.entries(require('../tools/output-layout').legacy)) {
    state.moves.push({from:store.rel(old(area)),to:store.rel(current(folder))});
  }
  store.save(state);
  return {old,current};
}

test('migrated report embeds images across changed area depths without rewriting the report', t => {
  const {old,current} = fixture(t);
  const report = current('reports','report.md');
  fs.writeFileSync(report,'![证据](../02-analysis/ui%20proof.png)');
  fs.writeFileSync(current('analysis','ui proof.png'),'test-image');
  const before = sha256File(report);
  const html = require('../tools/dingtalk-report').portableReport(old('05-report','report.md'));
  assert.ok(html.includes('data:image/png;base64,' + Buffer.from('test-image').toString('base64')));
  assert.equal(sha256File(report),before);
});

test('source reviews return usable asset and baseline evidence paths, preserving historical pins', t => {
  const {old,current} = fixture(t);
  const asset = current('docs','source.md'), file = old('01-requirement','source.md');
  fs.writeFileSync(asset,'第 1 行\n业务规则');
  const sha256 = sha256File(asset);
  const packet = current('docs','document.json');
  writeDocument(packet,{operation:'requirement_document_fetch',requirement_documents:[{content:'正文'}],
    assets:[{id:'asset',file,sha256}],review_items:[{asset_id:'asset'}]});
  const before = sha256File(packet);
  const result = require('../tools/requirement-understanding').scaffoldUnderstanding(
    old('01-requirement','document.json'),old('02-analysis','rules.json'));
  assert.equal(readDocument(result.file).review_items[0].file,asset);
  assert.equal(sha256File(packet),before);
  const [proof] = require('../tools/business-baseline-review').collectRuleEvidence({cases:[{
    case_id:'C1',metadata:{evidence_refs:[{file,quote:'业务规则'}]}}]});
  assert.deepEqual([proof.file,proof.sha256,proof.line],[asset,sha256,2]);
});

test('stage delegation projects migrated sources and isolates each bound draft in its own case version', async t => {
  const {old,current} = fixture(t);
  const workflow = old('02-analysis','workflow.json');
  const cases = old('03-cases','v002','cases.json');
  writeDocument(cases,{cases:[]});
  writeDocument(workflow,{output_layout:{case_version:path.dirname(cases)},artifacts:{cases:{file:cases}}});
  const before = sha256File(workflow);
  const flow = require('../tools/agent-workflow');
  t.mock.method(flow,'nextStep',()=>({stage:'bind',stage_agents:[{role:'case_binding'}],eligible_case_ids:['C1']}));
  t.mock.method(flow,'validateArtifact',()=>{});
  t.mock.method(require('../tools/requirement-case-binding'),'bindRequirementCases',(source,plan,out)=>{
    assert.equal(source,current('cases','v002','cases.json'));
    writeDocument(out,readDocument(plan));
  });
  const run = () => require('../tools/stage-agent').dispatch(workflow,'case_binding',null,async (_, {stage})=>{
    const packet = readDocument(path.join(stage.dir,'task.json'));
    assert.equal(packet.cases.file,current('cases','v002','cases.json'));
    writeDocument(packet.output,{cases:[{case_id:'C1'}]});
  });
  const first = await run(), second = await run();
  assert.notEqual(first.artifact,second.artifact);
  assert.ok(first.artifact.startsWith(current('cases','v002')+path.sep));
  assert.ok(first.receipt_file.startsWith(current('analysis','stage-agents')+path.sep));
  assert.equal(sha256File(workflow),before);
});
