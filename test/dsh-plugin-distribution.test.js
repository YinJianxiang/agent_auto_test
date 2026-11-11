'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), os = require('node:os'), crypto = require('node:crypto');
const { pathToFileURL } = require('node:url');
const runtime = require('../scripts/distribution/plugin/runtime.cjs');
function fixture(t) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-auto-test-'));
  t.after(() => { const rel = path.relative(os.tmpdir(), base); if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) throw Error('UNSAFE_TEST_CLEANUP'); fs.rmSync(base, { recursive: true, force: true }); });
  const pkg = path.join(base, 'plugin'), workspace = path.join(base, 'workspace with spaces');
  fs.mkdirSync(path.join(pkg, 'engine', 'tools'), { recursive: true }); fs.mkdirSync(workspace);
  fs.writeFileSync(path.join(pkg, 'package.json'), JSON.stringify({ dependencies: {} }));
  fs.writeFileSync(path.join(pkg, 'engine', '.env.example'), 'MARKET_ADMIN_BASE_URL=\n');
  fs.writeFileSync(path.join(pkg, 'engine', 'tools', 'case-cli.js'), 'console.log(JSON.stringify(process.argv.slice(2)))');
  const files = ['.env.example', 'tools/case-cli.js'].map(file => ({ file, sha256: crypto.createHash('sha256').update(fs.readFileSync(path.join(pkg, 'engine', file))).digest('hex') }));
  fs.writeFileSync(path.join(pkg, 'engine', 'release-manifest.json'), JSON.stringify({ version: 'test', files }));
  return { base, pkg, workspace };
}
test('installation is idempotent and preserves local credentials and shared output', t => {
  const { pkg, workspace } = fixture(t), first = runtime.installWorkspace(workspace, pkg);
  fs.writeFileSync(path.join(first.engine, '.env'), 'PRIVATE_TEST_TOKEN=local-only');
  fs.writeFileSync(path.join(first.output, 'report.txt'), 'evidence');
  const again = runtime.installWorkspace(workspace, pkg);
  assert.equal(again.installed, false);
  assert.equal(fs.readFileSync(path.join(again.engine, '.env'), 'utf8'), 'PRIVATE_TEST_TOKEN=local-only');
  assert.equal(fs.readFileSync(path.join(again.engine, 'output/report.txt'), 'utf8'), 'evidence');
});
test('corrupt package, traversal, unowned target and modified engine are refused without overwriting data', t => {
  const { pkg, workspace } = fixture(t);
  const manifest = path.join(pkg, 'engine/release-manifest.json'), original = JSON.parse(fs.readFileSync(manifest));
  fs.writeFileSync(manifest, JSON.stringify({ files: [{ file: '../../escape', sha256: 'x' }] }));
  assert.throws(() => runtime.installWorkspace(workspace, pkg), /PATH_OUTSIDE_PACKAGE/);
  fs.writeFileSync(manifest, JSON.stringify(original));
  const installed = runtime.installWorkspace(workspace, pkg);
  fs.writeFileSync(path.join(installed.engine, 'tools/case-cli.js'), 'local change');
  assert.throws(() => runtime.installWorkspace(workspace, pkg), /INSTALLED_ENGINE_CHANGED/);
  assert.equal(fs.readFileSync(path.join(installed.engine, 'tools/case-cli.js'), 'utf8'), 'local change');
  const other = path.join(workspace, 'other'); fs.mkdirSync(path.join(other, '.test-workbench/agent-auto-test'), { recursive: true });
  assert.throws(() => runtime.installWorkspace(other, pkg), /UNOWNED_ENGINE_DIRECTORY/);
});
test('version change preserves configuration and evidence instead of replacing a live workspace', t => {
  const { pkg, workspace } = fixture(t), installed = runtime.installWorkspace(workspace, pkg);
  fs.writeFileSync(path.join(installed.engine, '.env'), 'local configuration');
  const file = path.join(pkg, 'engine/release-manifest.json'), manifest = JSON.parse(fs.readFileSync(file));
  manifest.files.push({ file: 'new-file.md', sha256: 'new-version' }); fs.writeFileSync(file, JSON.stringify(manifest));
  assert.throws(() => runtime.installWorkspace(workspace, pkg), /ENGINE_VERSION_CHANGED/);
  assert.equal(fs.readFileSync(path.join(installed.engine, '.env'), 'utf8'), 'local configuration');
});
test('native tool routes command arguments literally and exposes exit codes and local logs', async t => {
  const { pkg, workspace } = fixture(t), tools = runtime.createTools(pkg);
  const tool = tools.find(t => t.name === 'auto_test_command'), controller = new AbortController();
  const input = [';echo injected', '$(touch unwanted)', 'a & b'];
  const result = JSON.parse(await tool.execute({ command: 'cases', args: input }, { agent: { session: { header: { cwd: workspace } } }, signal: controller.signal }));
  assert.equal(result.exit_code, 0); assert.deepEqual(JSON.parse(result.output), input); assert.ok(fs.existsSync(result.log_file));
  await assert.rejects(tool.execute({ command: 'shell', args: [] }, { agent: { session: { header: { cwd: workspace } } }, signal: controller.signal }), /UNKNOWN_AUTO_TEST_COMMAND/);
  await assert.rejects(tool.execute({ command: 'cases' }, { signal: controller.signal }), /ACTIVE_DSH_WORKSPACE_REQUIRED/);
});
test('cancellation stops the owned command and leaves its local log', async t => {
  const { pkg, workspace } = fixture(t), installed = runtime.installWorkspace(workspace, pkg);
  const script = path.join(installed.engine, 'wait.cjs'); fs.writeFileSync(script, 'setInterval(()=>{},1000)');
  const controller = new AbortController(), timer = setTimeout(() => controller.abort(), 200);
  t.after(() => clearTimeout(timer));
  await assert.rejects(runtime.run(process.execPath, [script], installed.engine, controller.signal), /COMMAND_CANCELLED/);
  assert.ok(fs.readdirSync(path.join(installed.engine, '.test-workbench/plugin-logs')).length);
});
test('DSH bundle entry registers all three native tools with canonical outputs', async () => {
  const plugin = await import(pathToFileURL(path.resolve('scripts/distribution/plugin/index.mjs')));
  const registered = []; plugin.apply({ tools: { register: tool => registered.push(tool) } });
  assert.deepEqual(plugin.inject, ['tools']);
  assert.deepEqual(registered.map(t => t.name), ['auto_test_setup', 'auto_test_guide', 'auto_test_command']);
  for (const tool of registered) assert.equal(tool.output.schema.type, 'string');
});
