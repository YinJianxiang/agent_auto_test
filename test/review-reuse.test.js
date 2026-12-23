'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path');
const { ROOT, writeDocument, readDocument, sha256File, hashDefinition } = require('../tools/common');
const { nextStep } = require('../tools/agent-workflow');
const contracts = require('../tools/requirement-contract');
const { scaffoldUnderstanding, ruleRevision } = require('../tools/requirement-understanding');

function fixture(t) {
  const base = path.join(ROOT,'.test-workbench');
  fs.mkdirSync(base,{recursive:true});
  const dir = fs.mkdtempSync(path.join(base,'review-reuse-'));
  t.after(()=>{
    assert.equal(path.dirname(dir),base);
    fs.rmSync(dir,{recursive:true,force:true});
  });
  const evidence = path.join(dir,'document.json'), rules = path.join(dir,'rules.json');
  const workflow = path.join(dir,'flow.json');
  const pin = file => ({file,sha256:sha256File(file)});
  writeDocument(evidence,{operation:'requirement_document_fetch',status:'READY_FOR_CODEX',
    requirement_documents:[{id:'doc',status:'FETCHED',content:'Display title'}]});
  scaffoldUnderstanding(evidence,rules);
  const catalog = readDocument(rules), doc = catalog.documents[0];
  for (const row of Object.values(catalog.assessment)) Object.assign(row,{status:'reviewed',reason:'Fixture'});
  const rule = {id:'R',module:'demo',origin:'explicit',expected:'Title',inputs:[],preconditions:[],
    scope:{systems:['demo'],business_lines:[],pages:['Demo'],roles:[]},
    evidence_refs:[{...pin(doc.file),line:1,quote:'Display title'}]};
  rule.review = {status:'confirmed',reviewer:'fixture',reason:'Literal',definition_revision:ruleRevision(rule)};
  catalog.rules = [rule];
  catalog.complete = true;
  function save() {
    writeDocument(rules,catalog);
    writeDocument(workflow,{workflow_id:'fixture',workflow_version:1,artifacts:{evidence:pin(evidence),rules:pin(rules)}});
  }
  save();
  return {workflow,evidence,doc,catalog,save};
}

test('one verified packet for next and discovery; changed evidence never uses it again',t=>{
  const {workflow,evidence} = fixture(t);
  const state = readDocument(workflow);
  delete state.artifacts.rules;
  writeDocument(workflow,state);
  const reads = t.mock.method(fs,'readFileSync');
  const step = nextStep(workflow);
  assert.equal(step.stage,'understand');
  assert.ok(step.knowledge_context.version);
  assert.equal(reads.mock.calls.filter(c=>c.arguments[0]===evidence).length,1);
  fs.appendFileSync(evidence,' ');
  assert.equal(nextStep(workflow).code,'ARTIFACT_CHANGED');
});

test('complete review reuses compilation; same-length source change, pending review and catalog edits do not',t=>{
  const {workflow,doc,catalog,save} = fixture(t);
  t.mock.method(require('../tools/knowledge/context'),'forWorkflow',()=>({}));
  const compile = t.mock.method(contracts,'compileRequirementContract');
  assert.equal(nextStep(workflow).stage,'generate');
  assert.equal(nextStep(workflow).stage,'generate');
  assert.equal(compile.mock.callCount(),1);
  fs.writeFileSync(doc.file,'Display other');
  assert.equal(nextStep(workflow).status,'NEEDS_RULE_REVIEW');
  assert.equal(compile.mock.callCount(),2);
  fs.writeFileSync(doc.file,'Display title');
  catalog.complete = false;
  save();
  assert.equal(nextStep(workflow).stage,'generate');
  assert.equal(nextStep(workflow).stage,'generate');
  assert.equal(compile.mock.callCount(),4);
  catalog.rules[0].expected = 'Changed';
  save();
  assert.equal(nextStep(workflow).status,'NEEDS_RULE_REVIEW');
});

test('batch checks every contract body but reads a shared source only once per validation',t=>{
  const {evidence} = fixture(t);
  const body = {version:1,rules:[{id:'R'}],revisions:[{file:evidence,sha256:sha256File(evidence)}]};
  const cases = Array.from({length:50},()=>({metadata:{requirement_contract:{...body,revision:hashDefinition(body)}}}));
  const reads = t.mock.method(fs,'readFileSync');
  assert.equal(contracts.invalidCaseContract(cases),false);
  assert.equal(reads.mock.calls.filter(c=>c.arguments[0]===evidence).length,1);
  cases.at(-1).metadata.requirement_contract.rules = [{id:'forged'}];
  assert.equal(contracts.invalidCaseContract(cases),true);
  cases.pop();
  fs.appendFileSync(evidence,' ');
  assert.equal(contracts.invalidCaseContract(cases),true);
});
