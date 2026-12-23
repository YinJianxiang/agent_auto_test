'use strict';
// Accept only trusted archives produced locally by package.ps1. Never point this at a live installation.
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { createHash } = require('node:crypto');
const { pathToFileURL } = require('node:url');
const { spawnSync } = require('node:child_process');
const assert = require('node:assert/strict');
const { checkAssets, modules } = require('./template/distribution/knowledge-assets.cjs');
const sha = f => createHash('sha256').update(fs.readFileSync(f)).digest('hex');
const read = f => JSON.parse(fs.readFileSync(f, 'utf8'));
const npm = process.env.npm_execpath || path.join(path.dirname(process.execPath), 'node_modules/npm/bin/npm-cli.js');
const args = process.argv.slice(2);
const archives = args.filter(arg => !arg.startsWith('--'));
assert(archives.length > 0, 'Usage: node scripts/distribution/verify-archives.cjs [--offline] [--extended] <dsh.tgz> <workspace.zip>');
// Prevent real integration configuration, NODE_PATH and user npm auth from being inherited.
const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => /^(?:PATH|PATHEXT|COMSPEC|SYSTEMROOT|WINDIR|APPDATA|LOCALAPPDATA|HOME|USERPROFILE|TEMP|TMP|TMPDIR|PLAYWRIGHT_BROWSERS_PATH)$/i.test(key)));
const base = fs.mkdtempSync(path.join(os.tmpdir(), 'agent dist '));
console.error('Isolated check directory:', base);
env.npm_config_userconfig = path.join(base, 'empty.npmrc');
env.npm_config_globalconfig = path.join(base, 'empty-global.npmrc');
function command(cwd, program, argv, expected = 0) {
  const result = spawnSync(program, argv, {cwd,env,encoding:'utf8',windowsHide:true,timeout:180000,maxBuffer:8*1024*1024});
  if (result.error) throw result.error;
  if (result.status !== expected) throw Error(`${argv.join(' ')} exited ${result.status}: ${(result.stderr || result.stdout).slice(-1200)}`);
  return result.stdout;
}
const npmRun = (cwd, script, argv = [], code = 0) => command(cwd, process.execPath, [npm,'run','--silent',script,'--',...argv],code);
const flags = ['--omit=dev','--ignore-scripts','--no-audit','--no-fund',...(args.includes('--offline') ? ['--offline'] : [])];
async function check(archive) {
  const dsh = archive.endsWith('.tgz');
  assert(dsh || archive.endsWith('.zip'));
  assert.equal(sha(archive), fs.readFileSync(archive+'.sha256','utf8').trim().split(/\s+/)[0].toLowerCase());
  const dir = fs.mkdtempSync(path.join(base, dsh ? 'dsh-' : 'workspace-'));
  if (dsh) command(dir, 'tar', ['-xf',archive]);
  else if (process.platform === 'win32') command(dir,'tar',['-xf',archive]);
  else command(dir,'unzip',['-q',archive]);
  const roots = fs.readdirSync(dir); assert.equal(roots.length,1);
  const extracted = path.join(dir,roots[0]);
  const engine = dsh ? path.join(extracted,'engine') : extracted;
  const manifest = read(path.join(engine,'release-manifest.json'));
  const packed = new Set(manifest.files.map(e=>e.file));
  assert.equal(packed.size,manifest.files.length);
  const knowledgeAssets = checkAssets(engine, packed);
  for (const file of ['.env.example','package-lock.json','docs/runtime/database-inventory.md','skills/test-data/SKILL.md','tools/data/session.js']) assert(packed.has(file),'missing '+file);
  for (const item of manifest.files) {
    assert(!/(^|\/)(?:\.env|\.auth|\.test-workbench|node_modules|output|test|tests|artifacts|evidence)(?:\/|$)/i.test(item.file));
    const file = path.join(engine,item.file);
    assert.equal(sha(file),item.sha256,item.file);
    assert(!/(?:[A-Za-z]:[\\/]+(?:Project|Users)[\\/]|\.test-workbench\/ask-core\/)/i.test(fs.readFileSync(file,'utf8')),'nonportable path: '+item.file);
  }
  const actual = fs.readdirSync(engine,{recursive:true}).filter(file=>fs.lstatSync(path.join(engine,file)).isFile());
  assert.equal(actual.length,packed.size+1);
  const pkg = read(path.join(engine,'package.json'));
  assert(Object.values(pkg.scripts).every(s=>/^node (?:--test )?(?:distribution|tools)\//.test(s)));
  command(engine,process.execPath,[npm,'ci',...flags]);
  for (const name of Object.keys(pkg.dependencies)) assert(fs.existsSync(path.join(engine,'node_modules',name,'package.json')));
  assert(JSON.parse(npmRun(engine,'doctor')).ready);
  const search = JSON.parse(npmRun(engine,'knowledge',['search','--query','快手管控']));
  assert.match(JSON.stringify(search), /control-testing|control\/kuaishou/, 'missing bundled control knowledge');
  const health = JSON.parse(npmRun(engine,'knowledge',['validate']));
  assert.deepEqual(health.issues.filter(issue=>['broken-reference','unknown-tool','sensitive','duplicate-id'].includes(issue.kind)),[]);
  assert.match(npmRun(engine,'data',['--help']),/redis/);
  assert.equal(JSON.parse(npmRun(engine,'data',['health'],2)).error,'PROJECT_ENV_MISSING');
  fs.copyFileSync(path.join(engine,'.env.example'),path.join(engine,'.env'),fs.constants.COPYFILE_EXCL);
  const missing = JSON.parse(npmRun(engine,'data',['health'],2));
  assert.equal(missing.checks.length,2);
  assert(missing.checks.every(check=>check.status==='MISSING_CONFIG'));
  assert.equal(JSON.parse(npmRun(engine,'requirements:smoke')).status,'PASS');
  assert.equal(JSON.parse(npmRun(engine,'demo:dry-run')).result.dry_run,true);
  assert.equal(JSON.parse(npmRun(engine,'demo')).result.summary.outcome,'PASS');
  const extra = [];
  if (args.includes('--extended')) for (const test of ['requirements:rules-smoke','reliability:smoke','agent:navigation-smoke','agent:smoke','agent:failure-smoke']) {
    npmRun(engine,test);extra.push(test);
  }
  const native = [];
  if (dsh) {
    // Simulate a host installing the original .tgz. The nested engine ci above is not the plugin install.
    const host = path.join(dir,'clean host'); fs.mkdirSync(host);
    fs.writeFileSync(path.join(host,'package.json'),JSON.stringify({name:'isolated-test-host',private:true}));
    command(host,process.execPath,[npm,'install','--package-lock-only',...flags,archive]);
    command(host,process.execPath,[npm,'ci',...flags]);
    const pluginRoot = path.join(host,'node_modules/@agent-auto-test/dsh');
    const plugin = await import(pathToFileURL(path.join(pluginRoot,'lib/index.mjs')));
    const tools = new Map(); plugin.apply({tools:{register:tool=>tools.set(tool.name,tool)}});
    native.push(...tools.keys()); assert.equal(native.length,3);
    const workspace = path.join(dir,'isolated workspace'); fs.mkdirSync(workspace);
    const exec = {agent:{session:{header:{cwd:workspace}}},signal:new AbortController().signal};
    const invoke = async (name,input) => JSON.parse(await tools.get(name).execute(input,exec));
    const setup = await invoke('auto_test_setup',{browser:false,python:false});
    assert(setup.ready && !fs.existsSync(setup.configuration) && fs.existsSync(setup.configuration_example));
    assert((await invoke('auto_test_guide',{topic:'test-data'})).text.includes('test-data'));
    for (const topic of ['knowledge','case-templates',...modules.map(name=>name+'-testing')]) {
      assert((await invoke('auto_test_guide',{topic})).text.trim(), 'empty guide: '+topic);
    }
    const result = await invoke('auto_test_command',{command:'demo',args:[]});
    assert.equal(result.exit_code,0,result.output); assert.equal(JSON.parse(result.output).result.summary.outcome,'PASS');
    assert.match(npmRun(setup.engine,'data',['--help']),/mysql/);
  }
  return {archive,sha256:sha(archive),format:dsh?'dsh':'workspace',manifestFiles:packed.size,ci:true,doctor:true,knowledgeAssets,localChromium:'PASS',requirementsFixture:'PASS',emptyDataProfile:'DENIED',extra,native};
}
(async()=>{process.env=env;for(const file of archives)console.log(JSON.stringify(await check(path.resolve(file))));})().catch(error=>{console.error(error.message);process.exitCode=1;});
