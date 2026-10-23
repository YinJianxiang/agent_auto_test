'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), { randomUUID } = require('node:crypto');
const { ROOT, writeDocument, readDocument, sha256File } = require('../tools/common');
const { validateScope, validateRuleExclusions, auditCoverage, profiles } = require('../tools/business-coverage');
const flow = require('../tools/agent-workflow');
function fixture(t) {
  const base=path.join(ROOT,'.test-workbench/coverage-tests'), dir=path.join(base,randomUUID());
  fs.mkdirSync(dir,{recursive:true});
  t.after(()=>{const relative=path.relative(base,dir);if(!relative || relative.startsWith('..') || path.isAbsolute(relative))throw Error('UNSAFE_CLEANUP');fs.rmSync(dir,{recursive:true,force:true});});
  const file=name=>path.join(dir,name), evidence=file('evidence.json');
  writeDocument(evidence,{operation:'requirement_document_fetch',requirement_documents:[{id:'d',content:'Synthetic batch creation requirement'}]});
  const knowledge=path.join(ROOT,'docs/business-knowledge/batch-creation-testing.md');
  const scope={version:1,profile:'batch-creation',review:{reviewer:'test',reason:'Explicit synthetic batch requirement'},sources:[{file:evidence,sha256:sha256File(evidence)},{file:knowledge,sha256:sha256File(knowledge)}],stages:profiles['batch-creation'].map(id=>({id,disposition:'required'}))};
  return {file,evidence,scope};
}
function caseFor(stage,status='planned') {
  return {case_id:stage,test_design:{steps:[{step_id:'S1',expected:`Independent expectation for ${stage}`}]},metadata:{business_coverage:[{stage_id:stage,status,application:`Verify ${stage}`,step_ids:['S1'],...(status==='blocked'?{blocked_reason:'Media session unavailable'}:{})}]}};
}
test('46 page cases cannot replace submission, batch result and media coverage',t=>{
  const f=fixture(t), source={cases:Array.from({length:46},(_,i)=>({...caseFor('configuration'),case_id:`PAGE-${i}`}))};
  const report=auditCoverage(f.scope,source);
  assert.deepEqual(report.issues,['BUSINESS_STAGE_UNCOVERED:submission','BUSINESS_STAGE_UNCOVERED:batch-result','BUSINESS_STAGE_UNCOVERED:media-verification']);
});
test('missing login preserves blocked media design and permits other stages, never selects blocked case',t=>{
  const f=fixture(t),source={cases:profiles['batch-creation'].map(s=>caseFor(s,s==='media-verification'?'blocked':'planned'))};
  const report=auditCoverage(f.scope,source,['configuration','submission','batch-result']);
  assert.equal(report.status,'mapped');assert.equal(report.requirement_complete,false);
  assert.equal(report.stages[3].status,'blocked');assert.deepEqual(report.stages[3].selected_case_ids,[]);
  assert.ok(auditCoverage(f.scope,source,['media-verification']).issues.includes('BLOCKED_COVERAGE_SELECTED:media-verification'));
});
test('Excel rule exclusion cannot authorize exclusion of media stage or dependent rules',t=>{
  const f=fixture(t),guidance=f.file('guidance.json');
  writeDocument(guidance,{speaker:'user',message_id:'synthetic-excel-exclusion',text:'Do not validate the asset Excel mapping.',exclusions:[{profile:'batch-creation',kind:'rule',id:'ASSET-EXCEL'}]});
  const ref={file:guidance,sha256:sha256File(guidance),quote:'Do not validate the asset Excel mapping.'};
  f.scope.rule_exclusions=[{id:'ASSET-EXCEL',exclusion:ref}];
  validateRuleExclusions(f.scope,{open_questions:[{status:'excluded',rule_ids:['ASSET-EXCEL']}]});
  assert.throws(()=>validateRuleExclusions(f.scope,{open_questions:[{status:'excluded',rule_ids:['ASSET-EXCEL','CREATE']}] }),/RULE_EXCLUSION_OUTSIDE_USER_SCOPE/);
  f.scope.stages[3]={id:'media-verification',disposition:'excluded',exclusion:ref};
  assert.throws(()=>validateScope(f.scope),/EXCLUSION_EXACT_SCOPE_REQUIRED/);
});
test('explicit stage exclusion is scoped and source changes invalidate approval',t=>{
  const f=fixture(t),guidance=f.file('guidance.json');
  writeDocument(guidance,{speaker:'user',message_id:'synthetic',text:'Exclude media verification in this fixture.',exclusions:[{profile:'batch-creation',kind:'stage',id:'media-verification'}]});
  f.scope.stages[3]={id:'media-verification',disposition:'excluded',exclusion:{file:guidance,sha256:sha256File(guidance),quote:'Exclude media verification'}};
  validateScope(f.scope);
  assert.equal(auditCoverage(f.scope,{cases:profiles['batch-creation'].slice(0,3).map(s=>caseFor(s))}).status,'mapped');
  fs.appendFileSync(guidance,'\n');assert.throws(()=>validateScope(f.scope),/EXCLUSION_SOURCE_REQUIRED/);
});
test('stage labels alone and nonexistent step references cannot satisfy coverage',t=>{
  const f=fixture(t),source={cases:profiles['batch-creation'].map(s=>caseFor(s))};
  source.cases[3].metadata.business_coverage[0].step_ids=['NONEXISTENT'];
  assert.ok(auditCoverage(f.scope,source).issues.some(i=>i.startsWith('COVERAGE_STEP_MAPPING_REQUIRED')));
  f.scope.stages.pop();assert.throws(()=>validateScope(f.scope),/BUSINESS_STAGES_REQUIRED/);
});
test('business coverage changes invalidate design review; batch knowledge cannot be omitted',t=>{
  const f=fixture(t),c=caseFor('media-verification');
  const revision=require('../tools/requirement-understanding').caseDesignRevision;
  const before=revision(c);c.metadata.business_coverage[0].status='blocked';
  assert.notEqual(revision(c),before);
  f.scope.sources=f.scope.sources.slice(0,1);
  assert.throws(()=>validateScope(f.scope),/BUSINESS_PROFILE_KNOWLEDGE_SOURCE_REQUIRED/);
});
test('v3 workflow requires scope and rejects page-only registration before design/binding',t=>{
  const f=fixture(t),workflow=f.file('workflow.json');flow.initWorkflow(workflow);
  assert.equal(readDocument(workflow).workflow_version,3);
  flow.recordArtifact(workflow,'evidence',f.evidence);
  const knowledge=f.file('knowledge.json');
  require('../tools/experience').retrieve({query:'fixture',scope:{systems:['demo'],business_lines:[],pages:[],roles:[]},store:f.file('empty-store'),output:knowledge,evidence:f.evidence});
  const k=readDocument(knowledge);k.review={reviewer:'test',reason:'Empty fixture store',decisions:[]};writeDocument(knowledge,k);
  assert.equal(flow.recordArtifact(workflow,'knowledge',knowledge).stage,'scope');
  const rules=f.file('rules.json');require('../tools/requirement-understanding').scaffoldUnderstanding(f.evidence,rules);
  assert.throws(()=>flow.recordArtifact(workflow,'rules',rules),/PREVIOUS_STAGE_REQUIRED/);
  const scope=f.file('scope.json');writeDocument(scope,f.scope);flow.recordArtifact(workflow,'scope',scope);
  flow.recordArtifact(workflow,'rules',rules);
  const cases=f.file('cases.json');writeDocument(cases,{cases:[caseFor('configuration')]});
  assert.throws(()=>flow.recordArtifact(workflow,'cases',cases),/BUSINESS_COVERAGE_GAPS/);
  assert.equal(readDocument(workflow).artifacts.cases,undefined);
});
