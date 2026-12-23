'use strict';
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const root = path.resolve(__dirname, '..');
const { sha256File } = require('../tools/common');
const failure = process.argv.includes('--failure');
const setup = spawnSync(process.execPath, [path.join(root, 'distribution/understanding-smoke.cjs')], { cwd: root, encoding: 'utf8', windowsHide: true });
if (setup.status !== 0) { console.error('AGENT_WORKFLOW_SETUP_FAILED'); process.exit(1); }
const source = JSON.parse(setup.stdout), fixture = source.evidence;
const dir = path.join(root, '.test-workbench', 'agent-workflow-smoke', `${Date.now()}-${process.pid}`);
fs.mkdirSync(dir, { recursive: true });
const file = name => path.join(dir, name), save = (name, data) => fs.writeFileSync(file(name), JSON.stringify(data, null, 2));
save('environment.json', { baseURL: 'http://127.0.0.1', database_mode: 'read-only' });
const env = { ...process.env, NODE_TEST_CONTEXT:'distribution-offline-smoke', DINGTALK_REPORT_TO:'', DINGTALK_REPORT_USER_ID:'', DINGTALK_REPORT_GROUP_ID:'', DINGTALK_CLI_PROFILE:'', HARNESS_PROJECT_CONFIG: path.join(fixture, 'project.json'), PLAYWRIGHT_ENV_FILE: file('environment.json') };
function cli(tool, args, expected = 0) {
  const child = spawnSync(process.execPath, [path.join(root, 'tools', tool), ...args], { cwd: dir, env, encoding: 'utf8', windowsHide: true });
  assert.equal(child.status, expected, 'CLI exit mismatch: ' + child.stdout.slice(0, 700)); return JSON.parse(child.stdout);
}
const workflow = file('workflow.json');
const flow = (command, args = [], expected = 0) => cli('agent-workflow-cli.js', [command, '--workflow', workflow, ...args], expected);
const record = (stage, ref) => flow('record', ['--stage', stage, '--file', ref]);
try {
  flow('init', ['--goal', failure ? 'Local intentional failure; preserve evidence' : 'Local synthetic browser acceptance']);
  record('evidence', path.join(fixture, 'evidence.json'));
  save('experience-scope.json',{systems:['demo'],business_lines:[],pages:['Project'],roles:[]});
  save('guidance.json',{speaker:'user',message_id:'synthetic-local-guidance',text:'For this synthetic Project page the heading must be Project.',scope:{systems:['demo'],business_lines:[],pages:['Project'],roles:[]}});
  cli('experience-cli.js',['capture','--input',file('guidance.json'),'--output',file('candidate.json')]);
  const experience=JSON.parse(fs.readFileSync(file('candidate.json')));
  Object.assign(experience,{status:'user-confirmed',category:'business-rule',trigger:'Synthetic Project heading test',review:{reviewer:'local fixture',reason:'Explicit scoped fixture instruction',basis:'explicit-user-guidance'}});
  save('reviewed-experience.json',experience);
  cli('experience-cli.js',['publish','--input',file('reviewed-experience.json'),'--store',file('experience-store')]);
  cli('experience-cli.js',['retrieve','--query','Local synthetic project heading','--scope',file('experience-scope.json'),'--store',file('experience-store'),'--evidence',path.join(fixture,'evidence.json'),'--output',file('knowledge.json')]);
  const knowledge=JSON.parse(fs.readFileSync(file('knowledge.json')));
  knowledge.review={reviewer:'local-workflow-fixture',reason:'Read explicit scoped fixture guidance',decisions:[{id:experience.id,decision:'adopt',reason:'Same literal heading and page scope'}]};save('knowledge.json',knowledge);
  record('knowledge',file('knowledge.json'));
  save('business-scope.json',{version:1,profile:'custom',review:{reviewer:'local-workflow-fixture',reason:'Synthetic heading-only requirement'},sources:[{file:path.join(fixture,'evidence.json'),sha256:sha256File(path.join(fixture,'evidence.json'))}],stages:[{id:'heading',disposition:'required'}]});
  record('scope',file('business-scope.json'));
  const generatedFile=path.join(fixture,'cases.json'),boundFixture=path.join(fixture,'bound.json');
  const generated=JSON.parse(fs.readFileSync(generatedFile)),boundData=JSON.parse(fs.readFileSync(boundFixture));
  for(const source of [generated,boundData]) for(const c of source.cases) {
    c.metadata.business_coverage=[{stage_id:'heading',status:'planned',application:'Verify literal Project heading',step_ids:['HEADING']}];
    c.metadata.design_revision=require('../tools/requirement-understanding').caseDesignRevision(c);
  }
  const usage=[{id:experience.id,revision:knowledge.candidates[0].revision,case_ids:[generated.cases[0].case_id],application:'The scoped user guidance supplies the independent expected heading Project'}];
  generated.metadata.experience_usage=usage;
  generated.metadata.generation_review.reviewed_revision=require('../tools/generation-review').auditGenerationReview(generated,generated.cases).current_revision;
  boundData.metadata.generation_review=generated.metadata.generation_review;
  fs.writeFileSync(generatedFile,JSON.stringify(generated,null,2));
  boundData.metadata.experience_usage=usage;boundData.metadata.binding_review.source_revision='sha256:'+sha256File(generatedFile);fs.writeFileSync(boundFixture,JSON.stringify(boundData,null,2));
  record('rules', path.join(fixture, 'rules.json'));
  const missingUsage=structuredClone(generated);delete missingUsage.metadata.experience_usage;save('missing-usage.json',missingUsage);
  assert.equal(flow('record',['--stage','cases','--file',file('missing-usage.json')],1).code,'ADOPTED_EXPERIENCE_CASE_USAGE_REQUIRED');
  const bindStep=record('cases',generatedFile);
  assert.equal(bindStep.stage,'bind');
  assert.equal(bindStep.generation_review.ready,true);
  let bound = path.join(fixture, 'bound.json');
  if (failure) {
    const plan = JSON.parse(fs.readFileSync(path.join(fixture, 'bindings.json')));
    plan.case_source_revision='sha256:'+sha256File(generatedFile);
    plan.cases[0].actions[0].url = 'data:text/html,<h1>Wrong</h1>';
    plan.cases[0].review.reason = 'Intentional failing local fixture; original Project expectation remains unchanged';
    save('failure-binding.json', plan); bound = file('failure-bound.json');
    cli('case-cli.js', ['bind', '--input', path.join(fixture, 'cases.json'), '--bindings', file('failure-binding.json'), '--output', bound]);
  }
  const ready = record('bound', bound); assert.equal(ready.stage, 'preparation');
  save('preparation.json',{bound_revision:sha256File(bound),reviewer:'local-workflow-fixture',reason:'Local literal page without remote systems or mutable business data',cases:JSON.parse(fs.readFileSync(bound)).cases.map(c=>({case_id:c.case_id,checks:['session','data','controls','initial-state'].map(id=>({id,status:'not-applicable',reason:'Synthetic data URI fixture'}))}))});
  assert.equal(record('preparation',file('preparation.json')).stage,'task');
  const caseId = JSON.parse(fs.readFileSync(bound)).cases[0].case_id;
  save('task-plan.json', { schema_version: 1, test_task_id: `AGENT-SMOKE-${Date.now()}-${process.pid}`, title: 'Local agent workflow integration', status: 'planned',
    case_source: { kind: 'file', ref: path.relative(root, bound), revision: 'sha256:' + sha256File(bound) }, selection: { mode: 'ids', case_ids: [caseId] },
    environment_ref: 'agent-local-smoke', actors: { primary: { account_profile: 'anonymous' } },
    execution_policy: { default: 'read-only', allowed: [], forbidden: ['direct-db-write', 'production-publish'] }, data_refs: [] });
  const task = cli('test-task-cli.js', ['create', '--file', file('task-plan.json')]); record('task', task.file);
  const run = cli('run-cli.js', ['create', '--task', task.file]); record('run', run.file);
  assert.equal(flow('next').stage, 'preflight');
  assert.equal(flow('execute', [], 1).code, 'WORKFLOW_NOT_READY_FOR_EXECUTION');
  assert.deepEqual(require('yaml').parse(fs.readFileSync(run.file, 'utf8')).results, {});
  assert.equal(flow('preflight').status, 'EXECUTION_READY');
  const executed = flow('execute', [], failure ? 1 : 0); assert.equal(executed.stage, 'diagnose');
  assert.equal(executed.execution_outcome, failure ? 'FAIL' : 'PASS');
  const runData = require('yaml').parse(fs.readFileSync(run.file, 'utf8'));
  assert.equal(runData.results[caseId].attempts.length, 1);
  assert.equal(flow('execute', [], 1).code, 'WORKFLOW_NOT_READY_FOR_EXECUTION');
  assert.equal(require('yaml').parse(fs.readFileSync(run.file, 'utf8')).results[caseId].attempts.length, 1);
  const attempt = runData.results[caseId].attempts[0];
  save('empty-diagnosis.json', { run_id: runData.run_id, run_revision: sha256File(run.file), reviewer: 'fixture', findings: [], limitations: [] });
  assert.equal(flow('record', ['--stage', 'diagnosis', '--file', file('empty-diagnosis.json')], 1).code, 'CURRENT_RUN_DIAGNOSIS_REQUIRED');
  save('diagnosis.json', { run_id: runData.run_id, run_revision: sha256File(run.file), reviewer: 'local-workflow-fixture',
    findings: [{ case_id: caseId, test_goal: 'Project page must display Project heading', expected: 'Project',
      actual: failure ? 'Wrong; live assertion failed' : 'Project; live assertion passed',
      failure_layer:'observation',cause_status:'confirmed',
      failed_step: attempt.actual?.failed_step ?? null,
      reason: failure ? 'Local fixture intentionally differs from unchanged requirement; no retry or expectation repair' : 'Independent literal matches local fixture heading',
      evidence: [{ file: run.file, sha256: sha256File(run.file) }] }], limitations: ['Synthetic local fixture; not DeepSeek Harness UI validation or real business coverage'] });
  const feedbackStep = record('diagnosis', file('diagnosis.json'));
  assert.equal(feedbackStep.stage,'feedback');
  save('empty-feedback.json',{operation:'experience_feedback',reviewer:'fixture',reason:'Intentional incomplete feedback',run_id:runData.run_id,run_revision:sha256File(run.file),knowledge_revision:sha256File(file('knowledge.json')),items:[]});
  assert.equal(flow('record',['--stage','feedback','--file',file('empty-feedback.json')],1).code,'EXPERIENCE_FEEDBACK_COVERAGE_REQUIRED');
  save('feedback.json',{operation:'experience_feedback',reviewer:'local-workflow-fixture',reason:'Scoped fixture evidence; no automatic promotion',run_id:runData.run_id,run_revision:sha256File(run.file),knowledge_revision:sha256File(file('knowledge.json')),
    items:[{id:experience.id,revision:knowledge.candidates[0].revision,result:failure?'inconclusive':'supported',reason:failure?'Intentional fixture mismatch leaves guidance unverified':'Literal independent heading assertion executed',evidence:[{file:run.file,sha256:sha256File(run.file)}]}]});
  const pending = flow('record',['--stage','feedback','--file',file('feedback.json')],1);
  assert.equal(pending.status,'CLOSEOUT_REQUIRED');
  const snapshot=JSON.parse(fs.readFileSync(workflow));assert.equal(snapshot.delivery_policy.required,false,'Run this offline fixture in an installation without a real report recipient');
  const reportFile=path.join(path.dirname(run.file),'report.md'),summary=require('../tools/run-state').summarizeRun(runData);
  save('closeout.json',{run_id:runData.run_id,run_revision:sha256File(run.file),reviewer:'local-workflow-fixture',report:{file:reportFile,sha256:sha256File(reportFile)},inventory:{case_ids:JSON.parse(fs.readFileSync(bound)).cases.map(c=>c.case_id),evidence:[{file:bound,sha256:sha256File(bound)}]},cleanup:{status:summary.cleanup_status,resource_status:summary.resource_cleanup_status,evidence:[{file:run.file,sha256:sha256File(run.file)}]},delivery:{status:'not-configured',reason:'Offline fixture has no report recipient; no real messages sent'}});
  const done = record('closeout',file('closeout.json'));
  assert.equal(done.status, 'COMPLETE'); assert.equal(done.execution_outcome, failure ? 'FAIL' : 'PASS');
  const stored=JSON.parse(fs.readFileSync(path.join(file('experience-store'),experience.id+'-v1.json')));
  assert.equal(stored.status,'user-confirmed');assert.equal(fs.readdirSync(file('experience-store')).length,1);
  const verification = { status: 'PASS', workflow_outcome: done.execution_outcome, actual_browser: true, retry_blocked: true, execution_before_preflight_blocked: true, empty_diagnosis_rejected: true,
    experience_capture_and_adoption:true,missing_usage_blocked:true,feedback_required:true,no_automatic_promotion:true,preparation_required:true,closeout_required:true,real_notification_sent:false,
    run_file: run.file, workflow, report_file: path.join(path.dirname(run.file), 'report.md'), deepseek_ui_validated: false };
  save('verification.json', verification); console.log(JSON.stringify(verification));
} catch (error) { console.error('AGENT_WORKFLOW_SMOKE_FAILED: ' + error.message); process.exitCode = 1; }
