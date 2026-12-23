'use strict';
// Run only the local fake child. Keep both registries and all generated files outside the project.
const fs = require('node:fs'), path = require('node:path'), os = require('node:os');
const child = require('node:child_process');
const { parseArgs } = require('node:util');
const assert = require('node:assert/strict');
const { values } = parseArgs({ options:{ before:{type:'string'}, history:{type:'string',default:'100'} } });
const history = Number(values.history), calls = 22;
assert(Number.isSafeInteger(history) && history >= 0);
const current = path.resolve(__dirname, '../tools');
const round = ms => Math.round(ms * 10) / 10;

async function sample(source, batch) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'tool-bench-'));
  const spawn = child.spawn, read = fs.readFileSync, rename = fs.renameSync;
  try {
    const tools = path.join(root, 'tools'), ops = path.join(root, 'ops-tools');
    fs.mkdirSync(tools); fs.mkdirSync(ops);
    for (const name of ['tool-execution','common','atomic-write','output-store','output-layout','output-home','output-report','execution-performance']) {
      const sourceFile = path.join(source, name + '.js');
      if (fs.existsSync(sourceFile)) fs.copyFileSync(sourceFile, path.join(tools, name + '.js'));
    }
    fs.copyFileSync(path.join(__dirname, '../ops-tools/catalog.json'), path.join(ops, 'catalog.json'));
    fs.cpSync(path.dirname(require.resolve('yaml/package.json')), path.join(root, 'node_modules/yaml'), { recursive:true });
    const store = require(path.join(tools, 'output-store'));
    const item = store.requirement({ key:'TAPD-1234567890123456789', title:'工具基准' });
    const runDir = store.allocate(store.area(item, 'runs'));
    const runFile = path.join(runDir, 'run.yaml');
    fs.writeFileSync(runFile, '{}'); store.register('runs', 'R', runFile);
    fs.writeFileSync(path.join(runDir,'summary.json'), JSON.stringify({run_id:'R',counts:{NOT_RUN:22}}));
    const base = store.area(item, 'analysis', 'tool-calls');
    const context = { task_id:'T', case_id:'C', step_id:'S', run_id:'R', requirement_dir:item.dir };
    for (let i=1; i<=history; i++) {
      const dir = path.join(base, 'call-' + String(i).padStart(3,'0'));
      fs.mkdirSync(dir, {recursive:true});
      fs.writeFileSync(path.join(dir,'invocation.json'),JSON.stringify({context,started_at:'2020-01-01',tool:'fake',status:'SUCCEEDED'}));
      for (const name of ['stdout.log','stderr.log','events.jsonl','receipt.json','index.html']) fs.writeFileSync(path.join(dir,name),'');
    }
    const fake = path.join(root, 'fake.cjs');
    fs.writeFileSync(fake, "require('fs').writeFileSync(process.argv.at(-1),'{}');console.log('ok');");
    const options = { program:process.execPath, prefix:[fake], catalog:{fake:{module:'fake'}} };
    const counts = { processes:0, invocation_reads:0, tool_indexes:0, requirement_reports:0, home_indexes:0 };
    let processMs = 0;
    child.spawn = (...args) => {
      assert.equal(args[0], process.execPath); assert.equal(args[1][0], fake);
      const start = performance.now(), p = spawn(...args); counts.processes++;
      p.once('close', () => { processMs += performance.now() - start; });
      return p;
    };
    const {executeTool,withToolBatch} = require(path.join(tools,'tool-execution'));
    require(path.join(tools,'output-report')); require(path.join(tools,'output-home'));
    const report = store.area(item,'reports','index.html');
    fs.readFileSync = (file,...rest) => {
      if (String(file).endsWith('invocation.json')) counts.invocation_reads++;
      return read(file,...rest);
    };
    fs.renameSync = (temp,target) => {
      if (target === path.join(base,'index.html')) counts.tool_indexes++;
      if (target === report) counts.requirement_reports++;
      if (target === path.join(store.OUTPUT,'index.html')) counts.home_indexes++;
      return rename(temp,target);
    };
    async function run() {
      for (let i=1; i<=calls; i++) {
        const result = await executeTool({ tool:'fake', args:[], context:{...context, case_id:'C'+i}, timeout_ms:10000 },options);
        assert.equal(result.status,'SUCCEEDED'); assert.equal(result.report_refresh_error,undefined);
        assert.equal(result.artifacts.length,4);
      }
    }
    const start = performance.now();
    if (batch) await withToolBatch(runDir, run); else await run();
    const elapsed = performance.now() - start;
    assert.equal(counts.processes,calls);
    assert.equal(counts.home_indexes,batch ? 1 : calls);
    assert.equal(counts.requirement_reports,batch ? 1 : calls);
    assert.equal(read(path.join(base,'index.html'),'utf8').match(/调用过程/g).length,history+calls);
    return { elapsed_ms:round(elapsed), spawn_to_close_ms:round(processMs), overhead_ms:round(elapsed-processMs), ...counts };
  } finally {
    child.spawn = spawn; fs.readFileSync = read; fs.renameSync = rename;
    assert.equal(path.dirname(root),path.resolve(os.tmpdir())); assert.match(path.basename(root),/^tool-bench-\w{6}$/);
    fs.rmSync(root,{recursive:true,force:true});
  }
}
(async () => {
  const before = await sample(path.resolve(values.before || current), false);
  const after = await sample(current, true);
  console.log(JSON.stringify({calls,history,baseline:values.before?'external':'current-single',before,after,
    overhead_reduction_pct:round(100*(1-after.overhead_ms/before.overhead_ms))},null,2));
})().catch(error => { console.error(error); process.exitCode = 1; });
