'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), { randomUUID } = require('node:crypto');
const { ROOT, writeDocument, readDocument, sha256File } = require('../tools/common');
const { initWorkflow, nextStep, recordArtifact: recordRaw, preflightIssues } = require('../tools/agent-workflow');
// Existing lifecycle tests use a genuinely empty scoped store, explicitly reviewed.
function recordArtifact(workflow,stage,file) {
 const result=recordRaw(workflow,stage,file);
 if(stage!=='evidence' || result.stage!=='knowledge')return result;
 const dir=path.dirname(workflow),out=path.join(dir,'knowledge.json');
 const scope={systems:['demo'],business_lines:[],pages:['Project'],roles:[]};
 if(fs.existsSync(out))fs.unlinkSync(out);
 require('../tools/experience').retrieve({query:'Project fixture',scope,store:path.join(dir,'empty-store'),output:out,evidence:file});
 const p=readDocument(out);p.review={reviewer:'fixture',reason:'No stored experience for this synthetic fixture',decisions:[]};writeDocument(out,p);
 recordRaw(workflow,'knowledge',out);
 const scopeFile=path.join(dir,'business-scope.json');
 writeDocument(scopeFile,{version:1,profile:'custom',review:{reviewer:'fixture',reason:'Synthetic heading-only requirement'},sources:[{file,sha256:sha256File(file)}],stages:[{id:'heading',disposition:'required'}]});
 return recordRaw(workflow,'scope',scopeFile);
}
const { scaffoldUnderstanding, ruleRevision } = require('../tools/requirement-understanding');

function fixture(t) {
  const base = path.join(ROOT, '.test-workbench/agent-workflow-tests'), dir = path.join(base, randomUUID()); fs.mkdirSync(dir, { recursive: true });
  t.after(() => {
    const relative = path.relative(base, dir);
    if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) throw Error('UNSAFE_TEST_CLEANUP');
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const file = name => path.join(dir, name), workflow = file('workflow.json');
  initWorkflow(workflow, { url: 'https://alidocs.dingtalk.com/i/nodes/fixture' });
  writeDocument(file('document.json'), { operation: 'requirement_document_fetch', status: 'READY_FOR_CODEX', requirement_documents: [{ id: 'd1', status: 'FETCHED', content: 'Project page must display Project.', meta: {} }] });
  return { file, workflow, dir };
}

test('cases-only CLI and historical generation-only flag restrict planning to cases',t=>{
  const f=fixture(t), state=readDocument(f.workflow);
  assert.equal(state.case_review,undefined);
  const cli=require('node:child_process').execFileSync(process.execPath,[path.join(ROOT,'tools/agent-workflow-cli.js'),'init','--workflow',f.file('only.json'),'--cases-only'],{windowsHide:true});
  assert.equal(JSON.parse(cli).cases_only,true);
  assert.equal(readDocument(f.file('only.json')).cases_only,true);
  delete state.cases_only;
  state.case_review={only:true};
  writeDocument(f.workflow,state);
  assert.equal(nextStep(f.workflow).planning.missing_evidence.at(-1).stage,'cases');
  assert.throws(()=>recordRaw(f.workflow,'bound',f.file('document.json')),/CASES_ONLY_WORKFLOW/);
});

test('knowledge discovery receives title and pinned evidence without replacing workflow skills or gates',t=>{
  const context=require('../tools/knowledge/context');
  const skills=['A','B'].map(name=>({name,path:`skills/${name}/SKILL.md`,reason:'Matched test topic'}));
  const calls=[];
  t.mock.method(context,'forWorkflow',(state,stage,options)=>{
    calls.push({state,stage,options});
    return {version:1,stage,skills,items:[{id:'K',version:2,path:'memory.md',summary:'Summary'}],warnings:[],gaps:['Review needed']};
  });
  const f=fixture(t),workflow=f.file('named.json');
  const initial=initWorkflow(workflow,{title:'Fixture topic',goal:'Test project'});
  assert.equal(calls.at(-1).state.title,'Fixture topic');
  assert.deepEqual(calls.at(-1).options,{root:ROOT,workflowFile:workflow});
  assert.deepEqual(initial.knowledge_context.skills,skills);
  assert.deepEqual(initial.skills,[{path:'skills/requirement-document/SKILL.md'}]);
  const step=recordRaw(workflow,'evidence',f.file('document.json'));
  assert.equal(step.stage,'knowledge');
  assert.equal(step.knowledge_context.items[0].summary,'Summary');
  assert.equal(calls.at(-1).state.artifacts.evidence.sha256,sha256File(f.file('document.json')));
  assert.equal(readDocument(workflow).artifacts.knowledge,undefined);
  fs.appendFileSync(f.file('document.json'),' ');
  const count=calls.length;
  assert.equal(nextStep(workflow).stage,'repair');
  assert.equal(calls.length,count);
});

test('discovery failure preserves legacy guidance and redacts local errors',t=>{
  const f=fixture(t),state=readDocument(f.workflow);
  state.workflow_version=1;
  writeDocument(f.workflow,state);
  t.mock.method(require('../tools/knowledge/context'),'forWorkflow',()=>{throw Error('private fixture');});
  const step=recordRaw(f.workflow,'evidence',f.file('document.json'));
  assert.equal(step.stage,'understand');
  assert.ok(step.knowledge_context.gaps.length);
  assert.doesNotMatch(JSON.stringify(step),/private fixture/);
});

test('new workflow cannot skip knowledge review and knowledge must reference current requirement evidence',t=>{
 const f=fixture(t);assert.equal(recordRaw(f.workflow,'evidence',f.file('document.json')).stage,'knowledge');
 scaffoldUnderstanding(f.file('document.json'),f.file('rules.json'));
 assert.throws(()=>recordRaw(f.workflow,'rules',f.file('rules.json')),/PREVIOUS_STAGE_REQUIRED/);
 writeDocument(f.file('fake.json'),{operation:'experience_retrieval',query:'x',scope:{systems:[],business_lines:[],pages:[],roles:[]},candidates:[],unavailable:[],review:{reviewer:'test',reason:'No matches',decisions:[]}});
 assert.throws(()=>recordRaw(f.workflow,'knowledge',f.file('fake.json')),/KNOWLEDGE_MUST_REFERENCE/);
});

test('workflow exposes incomplete generated design before locator binding',t=>{
 const f=fixture(t);recordArtifact(f.workflow,'evidence',f.file('document.json'));
 scaffoldUnderstanding(f.file('document.json'),f.file('rules.json'));
 const catalog=readDocument(f.file('rules.json')),source=catalog.documents[0];
 const rule={id:'H',module:'Project',scope:{systems:['demo'],business_lines:[],pages:['Project'],roles:[]},origin:'explicit',preconditions:[],inputs:[],expected:'Project heading',
 evidence_refs:[{file:source.file,sha256:sha256File(source.file),line:1,quote:'Project page must display Project.'}]};
 rule.review={status:'confirmed',reviewer:'fixture',reason:'Literal fixture rule',definition_revision:ruleRevision(rule)};
 catalog.rules=[rule];writeDocument(f.file('rules.json'),catalog);recordArtifact(f.workflow,'rules',f.file('rules.json'));
 writeDocument(f.file('project.json'),{systems:{demo:{classifier:{explicit:['demo']}}}});
 writeDocument(f.file('input.json'),{title:'demo',metadata:{target_system:'demo',rule_catalog:f.file('rules.json'),generate_from_rule_catalog:true}});
 require('../tools/case-generator').generateCaseSource(f.file('input.json'),f.file('cases.json'),{projectConfig:f.file('project.json')});
 const cases=readDocument(f.file('cases.json'));
 for(const c of cases.cases) {
   c.test_design={version:2,steps:[{step_id:'S1',expected:'Project heading'}]};
   c.metadata.business_coverage=[{stage_id:'heading',status:'planned',application:'Check heading',step_ids:['S1']}];
   c.metadata.design_revision=require('../tools/requirement-understanding').caseDesignRevision(c);
 }
 writeDocument(f.file('cases.json'),cases);
  const design=recordArtifact(f.workflow,'cases',f.file('cases.json'));
  assert.equal(design.stage,'design');
  assert.match(design.instruction,/独立审阅/);
});

test('context corrections reuse registered catalog, survive resume and never authorize actions',t=>{
  const f=fixture(t), flow=require('../tools/agent-workflow');
  const doc=f.file('document.json'), file=f.file('rules.json');
  recordArtifact(f.workflow,'evidence',doc);
  scaffoldUnderstanding(doc,file);
  const catalog=readDocument(file);
  catalog.business_context={scenarios:[{id:'a',module:'control',media:'kuaishou',basis:'inferred',evidence_refs:['doc:1']}]};
  writeDocument(file,catalog);
  const start=recordRaw(f.workflow,'rules',file);
  assert.equal(start.knowledge_context.mode,'structured');
  const pins=readDocument(f.workflow).artifacts;
  const patch={reason:'核对原文后更正',evidence_refs:['doc:1'],scenarios:[{id:'a',module:'dashboard',media:'bytedance'},{id:'b',module:'future'}]};
  assert.throws(()=>flow.reviseContext(f.workflow,{...patch,evidence_refs:['doc:2']}),/INVALID_BUSINESS_CONTEXT/);
  const changed=flow.reviseContext(f.workflow,patch);
  assert.deepEqual(changed.impact.scenarios,['a','b']);
  const resume=nextStep(f.workflow);
  assert.equal(resume.status,'NEEDS_RULE_REVIEW');
  assert.deepEqual(resume.knowledge_context.skills.map(x=>x.name),['dashboard-testing']);
  assert.deepEqual(resume.capability_context.preferred,[]);
  assert.deepEqual(readDocument(f.workflow).artifacts,pins);
  assert.equal(readDocument(f.workflow).context_updates[0].reason,patch.reason);
  assert.deepEqual(require('../tools/knowledge/context').forWorkflow(readDocument(f.workflow),'understand'),resume.knowledge_context);
});

test('entry returns parameter arrays and advances only after actual evidence registration', t => {
  const f = fixture(t), initial = nextStep(f.workflow);
  assert.equal(initial.stage, 'fetch'); assert.ok(Array.isArray(initial.commands[0].argv));
  const after = recordArtifact(f.workflow, 'evidence', f.file('document.json'));
  assert.equal(after.stage, 'understand'); assert.equal(after.status, 'ANALYST_ACTION_REQUIRED');
  assert.match(after.commands[0].argv.join(' '), /rules-init/);
});

test('out of order registration and evidence without source identity cannot bypass stages', t => {
  const f = fixture(t); writeDocument(f.file('rules.json'), { understanding_version: 1, rules: [], documents: [] });
  assert.throws(() => recordArtifact(f.workflow, 'rules', f.file('rules.json')), /PREVIOUS_STAGE_REQUIRED/);
  recordArtifact(f.workflow, 'evidence', f.file('document.json'));
  assert.throws(() => recordArtifact(f.workflow, 'rules', f.file('rules.json')), /RULES_MUST_REFERENCE/);
});

test('changed evidence blocks progress, and reviewed refresh invalidates downstream while retaining snapshots', t => {
  const f = fixture(t); recordArtifact(f.workflow, 'evidence', f.file('document.json'));
  scaffoldUnderstanding(f.file('document.json'), f.file('rules.json'));
  recordArtifact(f.workflow, 'rules', f.file('rules.json'));
  const before = readDocument(f.workflow), snapshot = before.artifacts.evidence.snapshot_file;
  const packet = readDocument(f.file('document.json')); packet.requirement_documents[0].content = 'A new requirement version'; writeDocument(f.file('document.json'), packet);
  assert.equal(nextStep(f.workflow).code, 'ARTIFACT_CHANGED');
  const after = recordArtifact(f.workflow, 'evidence', f.file('document.json'));
  assert.equal(after.stage, 'understand'); assert.equal(readDocument(f.workflow).artifacts.rules, undefined);
  assert.equal(readDocument(snapshot).requirement_documents[0].content, 'Project page must display Project.');
  assert.ok(readDocument(f.workflow).history.length > 0);
});

test('same registration is idempotent and does not invalidate later review', t => {
  const f = fixture(t); recordArtifact(f.workflow, 'evidence', f.file('document.json'));
  const before = fs.readFileSync(f.workflow, 'utf8');
  recordArtifact(f.workflow, 'evidence', f.file('document.json'));
  assert.equal(fs.readFileSync(f.workflow, 'utf8'), before);
});

test('no confirmed rules requests review; a confirmed subset can proceed without blanket approval', t => {
  const f = fixture(t); recordArtifact(f.workflow, 'evidence', f.file('document.json'));
  scaffoldUnderstanding(f.file('document.json'), f.file('rules.json'));
  assert.equal(recordArtifact(f.workflow, 'rules', f.file('rules.json')).status, 'NEEDS_RULE_REVIEW');
  const c = readDocument(f.file('rules.json')), source = c.documents[0];
  const rule = { id: 'HEADING', module: 'Project', scope: { systems: ['demo'], business_lines: [], pages: ['Project'], roles: [] }, origin: 'explicit',
    preconditions: [], inputs: [], expected: 'Project', evidence_refs: [{ file: source.file, sha256: sha256File(source.file), line: 1, quote: 'Project page must display Project.' }] };
  rule.review = { status: 'confirmed', reviewer: 'agent', reason: 'Explicit local fixture', definition_revision: ruleRevision(rule) };
  const inferred = structuredClone(rule); inferred.id = 'EXTENSION'; inferred.origin = 'extension'; inferred.review.definition_revision = ruleRevision(inferred);
  c.rules = [rule, inferred]; writeDocument(f.file('rules.json'), c);
  const next = recordArtifact(f.workflow, 'rules', f.file('rules.json'));
  assert.equal(next.stage, 'generate'); assert.deepEqual(next.eligible_rule_ids, ['HEADING']);
  const state=readDocument(f.workflow),file=f.file('partial-cases.json');
  writeDocument(file,{cases:[{case_id:'C1',metadata:{rule_ids:['HEADING','EXTENSION']}}]});
  state.artifacts.cases={file,sha256:sha256File(file)};
  const {reviewedConclusions}=require('../tools/agent-workflow');
  assert.deepEqual(reviewedConclusions(state,'bind',['C1']).rules.map(r=>r.id),['HEADING']);
  assert.deepEqual(reviewedConclusions(state,'bind',[]).rules,[]);
});

test('locks prevent concurrent mutation rather than automatically clearing uncertain executions', t => {
  const f = fixture(t); fs.writeFileSync(f.workflow + '.lock', '{}');
  assert.equal(nextStep(f.workflow).status, 'BUSY_OR_INTERRUPTED');
  assert.throws(() => recordArtifact(f.workflow, 'evidence', f.file('document.json')), /WORKFLOW_BUSY_OR_INTERRUPTED/);
  assert.ok(fs.existsSync(f.workflow + '.lock'));
});

test('dry-run exit success is insufficient when selected cases are unexecutable or traceability is blocked', () => {
  assert.deepEqual(preflightIssues({ dry_run: true, results: [{ executable: true }] }), []);
  assert.ok(preflightIssues({ dry_run: true, results: [{ executable: false }] }).includes('NON_EXECUTABLE_CASES'));
  assert.ok(preflightIssues({ dry_run: true, results: [] }).includes('NONEMPTY_SELECTION_REQUIRED'));
  assert.ok(preflightIssues({ dry_run: true, results: [{ executable: true }], business_review: { blocked: true } }).includes('RULE_TRACE_REVIEW_REQUIRED'));
  assert.ok(preflightIssues({ results: [{ executable: true }] }).includes('DRY_RUN_EVIDENCE_REQUIRED'));
});

test('failed document acquisition is explicitly blocked rather than treated as understanding success', t => {
  const f = fixture(t); writeDocument(f.file('failed.json'), { operation: 'requirement_document_fetch', status: 'FAILED', requirement_documents: [] });
  assert.equal(recordArtifact(f.workflow, 'evidence', f.file('failed.json')).status, 'BLOCKED');
});


test('scope can precede knowledge and survives independent knowledge refresh', t => {
  const f=fixture(t);
  recordRaw(f.workflow,'evidence',f.file('document.json'));
  const scopeFile=f.file('scope-independent.json');
  writeDocument(scopeFile,{version:1,profile:'custom',review:{reviewer:'fixture',reason:'Heading scope'},sources:[{file:f.file('document.json'),sha256:sha256File(f.file('document.json'))}],stages:[{id:'heading',disposition:'required'}]});
  const result=recordRaw(f.workflow,'scope',scopeFile);
  assert.equal(result.stage,'knowledge');
  assert.ok(result.planning.recordable_stages.includes('knowledge'));
  const scopeRef=readDocument(f.workflow).artifacts.scope;
  const out=f.file('independent-knowledge.json');
  require('../tools/experience').retrieve({query:'fixture',scope:{systems:['demo'],business_lines:[],pages:['Project'],roles:[]},store:f.file('empty'),output:out,evidence:f.file('document.json')});
  const packet=readDocument(out);packet.review={reviewer:'fixture',reason:'No candidates',decisions:[]};writeDocument(out,packet);
  recordRaw(f.workflow,'knowledge',out);
  packet.review.reason='Reviewed again';writeDocument(out,packet);
  recordRaw(f.workflow,'knowledge',out);
  assert.deepEqual(readDocument(f.workflow).artifacts.scope,scopeRef);
  const changed=readDocument(f.file('document.json'));changed.note='new source';writeDocument(f.file('document.json'),changed);
  recordRaw(f.workflow,'evidence',f.file('document.json'));
  assert.equal(readDocument(f.workflow).artifacts.scope,undefined);
  assert.equal(readDocument(f.workflow).artifacts.knowledge,undefined);
});
