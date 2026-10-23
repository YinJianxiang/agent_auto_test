'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),{randomUUID}=require('node:crypto'),{execFileSync}=require('node:child_process');
const {ROOT,readDocument,writeDocument,sha256File}=require('../tools/common');
const code=require('../tools/code-assistance'),flow=require('../tools/agent-workflow');

function fixture(t,{missing=false}={}) {
  const base=path.join(ROOT,'.test-workbench/code-assistance-tests'),dir=path.join(base,randomUUID()),repo=path.join(dir,'repository');
  fs.mkdirSync(repo,{recursive:true});
  const git=args=>execFileSync('git',['-c','user.name=Fixture','-c','user.email=fixture@example.invalid','-c','commit.gpgsign=false','-C',repo,...args],{encoding:'utf8',windowsHide:true,stdio:['ignore','pipe','ignore']}).trim();
  git(['init','--quiet','--template=']);
  fs.writeFileSync(path.join(repo,'.gitignore'),'.env\n');
  fs.writeFileSync(path.join(repo,'router.ts'),"const route = '/newdz/demo';\nconst api = '/api/projects';\nconst password = 'private-value-for-demo';\n");
  fs.writeFileSync(path.join(repo,'service.java'),'select * from project_record;\n');
  fs.writeFileSync(path.join(repo,'.env'),'PASSWORD=never-copy-demo\n');
  git(['add','.']);git(['commit','--quiet','-m','fixture']);
  const file=name=>path.join(dir,name),config=file('code-repositories.json'),workflow=file('workflow.json');
  writeDocument(config,{version:1,repositories:[{id:'web',kind:'frontend',systems:['demo'],root:missing?path.join(dir,'missing'):repo}]});
  flow.initWorkflow(workflow,{'with-code':true,'code-config':config,goal:'Check demo route'});
  writeDocument(file('evidence.json'),{operation:'requirement_document_fetch',status:'READY_FOR_CODEX',requirement_documents:[{id:'doc',status:'FETCHED',content:'Demo projects page displays projects.'}]});
  flow.recordArtifact(workflow,'evidence',file('evidence.json'));
  require('../tools/experience').retrieve({query:'Demo',scope:{systems:['demo'],business_lines:[],pages:['projects'],roles:[]},store:file('empty-store'),evidence:file('evidence.json'),output:file('knowledge.json')});
  const k=readDocument(file('knowledge.json'));k.review={reviewer:'fixture',reason:'No registered experience',decisions:[]};writeDocument(file('knowledge.json'),k);
  flow.recordArtifact(workflow,'knowledge',file('knowledge.json'));
  const query={systems:['demo'],terms:['demo','/api/projects','project_record']};
  const collect=(name='code.json',q=query)=>code.collect({workflow,query:q,output:file(name)});
  const review=r=>{r.review={reviewer:'fixture',reason:'Read literal fixture code; running deployment not verified',repository_reviews:r.repositories.map(x=>({id:x.id,decision:x.status==='unavailable'?'unavailable':'reviewed',reason:'Fixture checkout inspected'})),findings:code.REVIEW_KINDS.map(kind=>({kind,status:r.repositories[0].evidence.length?'reviewed':'unresolved',evidence_ids:r.repositories[0].evidence.slice(0,1).map(e=>e.id),reason:'Fixture evidence only; not a business acceptance oracle',affected_rule_ids:[],proposed_scenarios:[]})),limitations:['Deployment revision unknown']};return r;};
  t.after(()=>{const rel=path.relative(base,dir);if(!rel||rel.startsWith('..')||path.isAbsolute(rel))throw Error('UNSAFE_TEST_CLEANUP');fs.rmSync(dir,{recursive:true,force:true});});
  return {dir,repo,git,file,config,workflow,query,collect,review};
}

test('code stage precedes scope only when explicitly enabled and requires actual review',t=>{
  const f=fixture(t);const next=flow.nextStep(f.workflow);assert.equal(next.stage,'code');assert.equal(next.commands[0].argv[2],'collect');
  assert.throws(()=>flow.recordArtifact(f.workflow,'scope',f.file('scope.json')),/PREVIOUS_STAGE_REQUIRED/);
  const r=f.collect();assert.throws(()=>code.validateReport(r),/LOCAL_CODE_REVIEW_REQUIRED/);
  writeDocument(f.file('code.json'),f.review(r));assert.equal(flow.recordArtifact(f.workflow,'code',f.file('code.json')).stage,'scope');
  const legacy=f.file('legacy.json');flow.initWorkflow(legacy);assert.equal(readDocument(legacy).code_assistance,undefined);
});
test('read-only evidence stays local, omits root paths and sensitive lines, and cannot enter experience capture',t=>{
  const f=fixture(t),r=f.collect();assert.ok(r.repositories[0].evidence.some(x=>x.file==='router.ts'&&x.line===1));
  assert.ok(r.repositories[0].evidence.every(x=>!path.isAbsolute(x.file)&&/^[a-f0-9]{64}$/.test(x.sha256)));
  assert.doesNotMatch(JSON.stringify(r),/private-value-for-demo|never-copy-demo/);assert.ok(r.repositories[0].skipped.some(s=>s.reason==='sensitive-line'));
  assert.equal(r.repositories[0].deployment.verification,'not-verified-against-running-environment');
  assert.throws(()=>require('../tools/experience').capture(f.file('code.json'),f.file('candidate.json')),/EXPERIENCE_TEST_DATA_NOT_ALLOWED/);
  assert.throws(()=>code.collect({workflow:f.workflow,query:f.query,output:path.join(ROOT,'docs/code-should-not-be-written.json')}),/CODE_LOCAL_TASK_PATH_REQUIRED/);
  assert.throws(()=>code.loadConfig(path.join(ROOT,'docs/examples/code-repositories.example.json')),/CODE_LOCAL_TASK_PATH_REQUIRED/);
  const head=f.git(['rev-parse','HEAD']);code.validateReport(f.review(r));assert.equal(f.git(['rev-parse','HEAD']),head);
});
test('uncommitted changes, new files, and later commits invalidate current code proof',t=>{
  const f=fixture(t),r=f.review(f.collect());writeDocument(f.file('code.json'),r);flow.recordArtifact(f.workflow,'code',f.file('code.json'));
  fs.appendFileSync(path.join(f.repo,'router.ts'),"const next = '/demo-next';\n");
  assert.throws(()=>code.validateReport(r),/LOCAL_CODE_CHECKOUT_CHANGED/);assert.equal(flow.nextStep(f.workflow).code,'LOCAL_CODE_CHECKOUT_CHANGED');
  fs.writeFileSync(path.join(f.repo,'router.ts'),"const route = '/newdz/demo';\nconst api = '/api/projects';\nconst password = 'private-value-for-demo';\n");
  fs.writeFileSync(path.join(f.repo,'new.ts'),"export const demo = true;\n");assert.throws(()=>code.validateReport(r),/LOCAL_CODE_CHECKOUT_CHANGED/);
  f.git(['add','.']);f.git(['commit','--quiet','-m','later']);assert.throws(()=>code.validateReport(r),/LOCAL_CODE_CHECKOUT_CHANGED/);
});
test('changed local configuration is pinned and requires a new workflow',t=>{
  const f=fixture(t),r=f.review(f.collect());const c=readDocument(f.config);c.repositories[0].systems.push('another');writeDocument(f.config,c);
  assert.throws(()=>code.validateReport(r),/LOCAL_CODE_CONFIG_CHANGED/);assert.throws(()=>f.collect('next-code.json'),/LOCAL_CODE_CONFIG_CHANGED_START_NEW_WORKFLOW/);
});
test('declared Git revision comparisons show changed files without claiming deployment matches reality',t=>{
  const f=fixture(t),base=f.git(['rev-parse','HEAD']);fs.appendFileSync(path.join(f.repo,'router.ts'),"const demo2 = true;\n");f.git(['add','.']);f.git(['commit','--quiet','-m','change']);
  const c=readDocument(f.config);Object.assign(c.repositories[0],{base_ref:base,head_ref:'HEAD',deployment:{environment:'test',revision:'HEAD'}});writeDocument(f.config,c);
  const s=readDocument(f.workflow);s.code_assistance.config.sha256=sha256File(f.config);writeDocument(f.workflow,s);
  const r=f.collect();assert.ok(r.repositories[0].comparison.changed_files.some(x=>x.file==='router.ts'&&x.status==='M'));
  assert.equal(r.repositories[0].deployment.checkout_matches_declared_revision,true);assert.equal(r.repositories[0].deployment.verification,'not-verified-against-running-environment');
});
test('no matches, scan limits, missing repositories and wrong system scopes stay explicit',t=>{
  const f=fixture(t),r=f.collect('limited.json',{systems:['demo'],terms:['demo'],max_files:1,max_matches:1});assert.equal(r.repositories[0].truncated,true);
  const empty=f.review(f.collect('empty.json',{systems:['demo'],terms:['does-not-exist']}));assert.equal(empty.repositories[0].evidence.length,0);code.validateReport(empty);
  const budget=f.collect('bytes.json',{systems:['demo'],terms:['demo'],max_total_bytes:1});assert.equal(budget.repositories[0].truncated,true);assert.equal(budget.repositories[0].scanned_bytes,0);
  assert.throws(()=>f.collect('bad.json',{systems:['other'],terms:['demo']}),/CODE_QUERY_SCOPE_AND_TERMS_REQUIRED/);
  assert.throws(()=>f.collect('bad.json',{systems:['demo'],terms:['demo'],max_matches:1001}),/CODE_QUERY_LIMIT_INVALID/);
  const m=fixture(t,{missing:true}),missing=m.review(m.collect());assert.equal(missing.repositories[0].status,'unavailable');code.validateReport(missing);
  missing.review.repository_reviews[0].decision='reviewed';assert.throws(()=>code.validateReport(missing),/CODE_REPOSITORY_REVIEW_REQUIRED/);
});
test('a newly restored checkout requires refresh instead of preserving unavailable review',t=>{
  const f=fixture(t),config=readDocument(f.config),declared=config.repositories[0].root;
  config.repositories[0].root=path.join(f.dir,'restored');writeDocument(f.config,config);
  const state=readDocument(f.workflow);state.code_assistance.config.sha256=sha256File(f.config);writeDocument(f.workflow,state);
  const r=f.review(f.collect());code.validateReport(r);
  fs.renameSync(declared,config.repositories[0].root);
  assert.throws(()=>code.validateReport(r),/LOCAL_CODE_AVAILABILITY_CHANGED/);
});
test('report references, repository coverage, and complete analysis dimensions cannot be forged',t=>{
  const f=fixture(t),r=f.review(f.collect());code.validateReport(r);
  const changed=structuredClone(r);changed.repositories[0].evidence[0].file='../outside.ts';assert.throws(()=>code.validateReport(changed),/CODE_SOURCE_OUTSIDE_REPOSITORY/);
  const snippet=structuredClone(r);snippet.repositories[0].evidence[0].snippet='fake';assert.throws(()=>code.validateReport(snippet),/CODE_EVIDENCE_SNIPPET_CHANGED/);
  const id=structuredClone(r);id.review.findings[0].evidence_ids=['fake:1'];assert.throws(()=>code.validateReport(id),/CODE_ANALYSIS_EVIDENCE_REQUIRED/);
  const dimension=structuredClone(r);dimension.review.findings.pop();assert.throws(()=>code.validateReport(dimension),/CODE_ANALYSIS_DIMENSIONS_REQUIRED/);
  const repos=structuredClone(r);repos.review.repository_reviews=[];assert.throws(()=>code.validateReport(repos),/CODE_REPOSITORY_REVIEW_REQUIRED/);
});
test('symlinked local output cannot escape into another directory',t=>{
  const f=fixture(t),outside=path.join(f.dir,'outside'),junction=path.join(f.dir,'junction');fs.mkdirSync(outside);
  // Link an external temp path under a task path; both are removed by fixture cleanup.
  const target=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'code-outside-'));
  t.after(()=>fs.rmSync(target,{recursive:true,force:true}));
  try{fs.symlinkSync(target,junction,'junction');}catch(error){t.skip('Symlinks unavailable: '+error.code);return;}
  assert.throws(()=>code.localFile(path.join(junction,'report.json')),/CODE_LOCAL_TASK_PATH_REQUIRED/);
});
test('configuration status is optional but explicit source requests do not silently scan a hardcoded checkout',t=>{
  const f=fixture(t),missing=f.file('absent.json');assert.equal(code.status(missing).status,'not-configured');
  assert.throws(()=>flow.initWorkflow(f.file('bad-workflow.json'),{'with-code':true,'code-config':missing}),/LOCAL_CODE_CONFIG_NOT_FOUND/);
});
test('standard agent CLI enables local code stage using the configured local file',t=>{
  const f=fixture(t),workflow=f.file('cli-workflow.json');
  const out=execFileSync(process.execPath,[path.join(ROOT,'tools/agent-workflow-cli.js'),'init','--workflow',workflow,'--with-code'],{cwd:ROOT,encoding:'utf8',windowsHide:true,env:{...process.env,CODE_ASSIST_CONFIG:f.config}});
  assert.equal(JSON.parse(out).stage,'fetch');assert.equal(readDocument(workflow).code_assistance.enabled,true);assert.equal(readDocument(workflow).code_assistance.config.file,f.config);
});
