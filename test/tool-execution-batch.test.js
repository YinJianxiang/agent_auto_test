'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');
const store = require('../tools/output-store');
const { executeTool, withToolBatch, flushToolReports } = require('../tools/tool-execution');
const { analysis } = require('../tools/execution-performance');
const { rebuildRequirement } = require('../tools/output-report');

function fixture(n) {
  assert.notEqual(store.OUTPUT, path.join(store.ROOT, 'output'));
  const item = store.requirement({key:'TAPD-123456789012345678'+n,title:'批次'+n});
  const base = store.area(item, 'analysis','tool-calls');
  const run = store.allocate(store.area(item,'runs'));
  const request = { tool:'fake', timeout_ms:10000, args:[], context:{ task_id:'T', case_id:'C'+n, step_id:'S', requirement_dir:item.dir } };
  const script = "require('fs').writeFileSync(process.argv.at(-1),'receipt'); console.log('test');";
  const options = { program:process.execPath, prefix:['-e',script,'--'], cwd:run, catalog:{ fake:{module:'fake'} } };
  return { item, base, run, request, options, index:path.join(base,'index.html'), pending:path.join(base,'.reports-pending') };
}

test('batch persists per-attempt evidence and hashes immediately; one index and rollup even on throw', async () => {
  const {base,run,request,options,index,pending} = fixture(1);
  await assert.rejects(withToolBatch(run, async () => {
    const result = await executeTool(request, options);
    assert.equal(result.status,'SUCCEEDED');
    assert.equal(result.artifacts.length,4);
    for (const {file,sha256} of result.artifacts) {
      assert.equal(crypto.createHash('sha256').update(fs.readFileSync(path.join(result.directory,file))).digest('hex'),sha256);
    }
    assert.match(fs.readFileSync(result.report_file,'utf8'), /SUCCEEDED/);
    assert.equal(fs.existsSync(pending),true);
    assert.equal(fs.existsSync(index),false);
    fs.mkdirSync(path.join(base,'call-002')); // another allocator won the next number
    const next = await withToolBatch(run, () => executeTool(request,{...options,program:path.join(run,'missing-command')}));
    assert.equal(next.status,'START_FAILED'); assert.equal(next.call_id,'call-003');
    assert.equal(fs.existsSync(index),false);
    throw Error('STOP');
  }), /STOP/);
  assert.equal(fs.existsSync(pending),false);
  const body = fs.readFileSync(index,'utf8');
  assert.match(body,/SUCCEEDED/); assert.match(body,/START_FAILED/);
  const stages = Object.fromEntries(analysis(run).totals.map(r=>[r.stage,r.count]));
  assert.equal(stages['index.refresh'],1); assert.equal(stages['report.generate'],1);
  assert.equal(stages['tool.process'],2); assert.equal(stages['tool.validation'],2);
  assert.ok(stages['evidence.persist']>=4);
});

test('interrupted deferred run can be indexed through normal report or explicit flush without altering evidence', async () => {
  const {item,request,options,index,pending,base} = fixture(2);
  const result = await executeTool(request,{...options,deferReports:true});
  assert.equal(fs.existsSync(index),false);
  const original = fs.readFileSync(result.invocation_file,'utf8');
  const dir = path.join(base,'call-002'); fs.mkdirSync(dir);
  const partial = JSON.stringify({context:request.context,status:'IN_PROGRESS',started_at:'2020',tool:'fake'});
  fs.writeFileSync(path.join(dir,'invocation.json'),partial);
  rebuildRequirement(item);
  assert.match(fs.readFileSync(index,'utf8'),/IN_PROGRESS/);
  assert.equal(fs.existsSync(pending),false);
  assert.equal(flushToolReports(item.dir).index_file,index);
  assert.equal(fs.readFileSync(result.invocation_file,'utf8'),original);
  assert.equal(fs.readFileSync(path.join(dir,'invocation.json'),'utf8'),partial);
  assert.equal(fs.readdirSync(base).filter(name=>name.startsWith('call-')).length,2);
  assert.throws(()=>flushToolReports(base), /REQUIREMENT_DIRECTORY_REQUIRED/);
});

test('single-call compatibility with registered run; no deferred state, performance excludes arguments', async () => {
  const {run,request,options,index,pending} = fixture(3);
  const runFile = path.join(run,'run.yaml'); fs.writeFileSync(runFile,'{}');
  request.context.run_id='test-batch-single'; store.register('runs',request.context.run_id,runFile);
  request.args=['argument-not-in-telemetry'];
  const result = await executeTool(request,options);
  assert.equal(result.status,'SUCCEEDED'); assert.equal(result.report_refresh_error,undefined);
  assert.match(fs.readFileSync(index,'utf8'),/SUCCEEDED/);
  assert.equal(fs.existsSync(pending),false);
  assert.doesNotMatch(fs.readFileSync(path.join(run,'performance.jsonl'),'utf8'),/argument-not-in-telemetry/);
});

test('a mid-call refresh cannot consume the terminal pending marker', async () => {
  const {item,request,options,index,pending} = fixture(4);
  const call = executeTool(request,{...options,deferReports:true});
  flushToolReports(item.dir,{refreshRequirement:false});
  assert.match(fs.readFileSync(index,'utf8'),/IN_PROGRESS/);
  assert.equal(fs.existsSync(pending),false);
  const result = await call;
  assert.equal(result.status,'SUCCEEDED');
  assert.equal(fs.existsSync(pending),true);
  flushToolReports(item.dir);
  assert.match(fs.readFileSync(index,'utf8'),/SUCCEEDED/);
});

test('CLI deferred run and standalone flush work across processes with an isolated fake tool', () => {
  const {run} = fixture(5);
  const tools = path.join(run,'tools'), ops = path.join(run,'ops-tools'), requirement = path.join(run,'output','REQ');
  for (const dir of [tools,ops,requirement]) fs.mkdirSync(dir,{recursive:true});
  for (const name of ['tool-execution-cli','tool-execution','common','output-store','output-layout','atomic-write','execution-performance']) {
    fs.copyFileSync(path.join(store.ROOT,'tools',name+'.js'),path.join(tools,name+'.js'));
  }
  fs.writeFileSync(path.join(ops,'catalog.json'),JSON.stringify({fake:{module:'fake'}}));
  const file = path.join(run,'request.json');
  fs.writeFileSync(file,JSON.stringify({tool:'fake',args:[],timeout_ms:10000,context:{requirement_dir:requirement,task_id:'T',case_id:'C',step_id:'S'}}));
  const env = {...process.env, PYTHON:process.execPath}; delete env.NODE_TEST_CONTEXT;
  // Node rejects Python's -m switch immediately, without executing any script.
  const cli = (...args) => require('node:child_process').spawnSync(process.execPath,[path.join(tools,'tool-execution-cli.js'),...args],
    {env,cwd:run,windowsHide:true,encoding:'utf8'});
  const first = cli('run','--input',file,'--defer-reports');
  assert.equal(first.status,2,first.stderr);
  const result = JSON.parse(first.stdout);
  assert.equal(result.status,'FAILED');
  const index = path.join(path.dirname(result.directory),'index.html');
  assert.equal(fs.existsSync(index),false);
  const flush = cli('flush','--requirement-dir',requirement);
  assert.equal(flush.status,0,flush.stderr);
  assert.equal(JSON.parse(flush.stdout).index_file,index);
  assert.match(fs.readFileSync(index,'utf8'),/FAILED/);
});
