'use strict';
const { test } = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { executeTool } = require('../tools/tool-execution');
const { spawnSync } = require('node:child_process');
function fixture(t, script) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'tool-execution-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.mkdirSync(path.join(root, 'output', 'REQ'), { recursive: true });
  fs.mkdirSync(path.join(root, 'ops-tools'));
  const file = path.join(root, 'fake.cjs'); fs.writeFileSync(file, script);
  return { request: { tool: 'account-sync', args: [], timeout_ms: 5000,
    context: { requirement_dir: 'output/REQ', task_id: 'T1', case_id: 'C1', step_id: 'S1' } },
    options: { root, program: process.execPath, prefix: [file] } };
}
test('tool execution preserves literal args, receipt, context and separate attempts', async t => {
  const { request, options } = fixture(t, `const fs=require('fs');fs.writeFileSync(process.argv.at(-1),JSON.stringify({args:process.argv.slice(2,-2)}));console.log('done');`);
  request.args = ['a b', '$(echo should-not-run)', '中文'];
  const [a, b] = await Promise.all([executeTool(request, options), executeTool(request, options)]);
  assert.notEqual(a.directory, b.directory);
  assert.equal(a.status, 'SUCCEEDED'); assert.equal(a.verification, 'NOT_VERIFIED');
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(a.directory, 'receipt.json'))).args, request.args);
  assert.deepEqual(a.context, request.context);
  assert.equal(a.artifacts.length, 4);
  assert.match(fs.readFileSync(a.report_file, 'utf8'), /C1/);
});
test('nonzero exit retains failure and stderr', async t => {
  const { request, options } = fixture(t, `console.error('failed');process.exitCode=7;`);
  const result = await executeTool(request, options);
  assert.equal(result.status, 'FAILED'); assert.equal(result.exit_code, 7);
  assert.match(fs.readFileSync(path.join(result.directory, 'stderr.log'), 'utf8'), /failed/);
});
test('timeout preserves partial receipt without retry', async t => {
  const { request, options } = fixture(t, `require('fs').writeFileSync(process.argv.at(-1),'partial');setInterval(()=>{},1000);`);
  request.timeout_ms = 900;
  const result = await executeTool(request, options);
  assert.equal(result.status, 'TIMED_OUT'); assert.equal(result.reconciliation_required, true);
  assert.equal(fs.readFileSync(path.join(result.directory, 'receipt.json'), 'utf8'), 'partial');
});
test('cancellation waits for child exit and saves cancelled state', async t => {
  const { request, options } = fixture(t, `setInterval(()=>{},1000);`);
  const controller = new AbortController(); options.signal = controller.signal;
  const pending = executeTool(request, options); setTimeout(() => controller.abort(), 300);
  const result = await pending;
  assert.equal(result.status, 'CANCELLED'); assert.equal(result.reconciliation_required, true);
});
test('missing executable records start failure', async t => {
  const { request, options } = fixture(t, ''); options.program = path.join(options.root, 'nonexistent-executable');
  const result = await executeTool(request, options);
  assert.equal(result.status, 'START_FAILED'); assert.equal(result.error_code, 'ENOENT');
});
test('stdout secrets spanning chunks are redacted', async t => {
  const { request, options } = fixture(t, `process.stdout.write('split-');setTimeout(()=>console.log('secret-value'),40);`);
  options.env = { TEST_TOKEN: 'split-secret-value' };
  const result = await executeTool(request, options);
  const log = fs.readFileSync(path.join(result.directory, 'stdout.log'), 'utf8');
  assert.match(log, /REDACTED/); assert.doesNotMatch(log, /secret-value/);
});
test('invalid context, unknown tool, output override and path escapes fail before execution', async t => {
  const { request, options } = fixture(t, '');
  for (const changed of [
    { ...request, tool: 'unknown' }, { ...request, args: ['--out=elsewhere'] },
    { ...request, context: { ...request.context, case_id: '' } },
    { ...request, context: { ...request.context, requirement_dir: '..' } },
  ]) await assert.rejects(executeTool(changed, options));
  assert.deepEqual(fs.readdirSync(path.join(options.root,'output/REQ')), []);
});
test('real material tool dry run creates receipt and input hashes without contacting service', async t => {
  const python = process.env.PYTHON || (process.platform === 'win32' ? 'python' : 'python3');
  if (spawnSync(python, ['-c', 'import requests'], { windowsHide: true }).status !== 0) return t.skip('Python requests unavailable');
  const { request, options } = fixture(t, '');
  const source = path.resolve(__dirname, '../ops-tools/market_admin'), target = path.join(options.root, 'ops-tools/market_admin');
  fs.mkdirSync(target);
  for (const file of fs.readdirSync(source).filter(f => f.endsWith('.py'))) fs.copyFileSync(path.join(source, file), path.join(target, file));
  const video = path.join(options.root, 'sample.mp4'); fs.writeFileSync(video, 'local-input');
  request.tool = 'material-upload'; request.args = ['--file', video, '--dry-run']; request.timeout_ms = 15000;
  options.program = python; delete options.prefix;
  // A non-routable address makes accidental real execution fail; dry-run must not construct the client.
  options.env = { MARKET_ADMIN_BASE_URL: 'invalid-local-dry-run-target' };
  const result = await executeTool(request, options);
  assert.equal(result.status, 'SUCCEEDED'); assert.equal(result.verification, 'NOT_VERIFIED');
  assert.equal(JSON.parse(fs.readFileSync(path.join(result.directory, 'receipt.json'))).status, 'dry-run');
  assert.match(result.inputs[0].sha256, /^[a-f0-9]{64}$/);
  assert.match(result.command.source_sha256, /^[a-f0-9]{64}$/);
});

test('registered ByteDance control tool dry run uses the real module and preserves scoped receipt', async t => {
  const python = process.env.PYTHON || (process.platform === 'win32' ? 'python' : 'python3');
  if (spawnSync(python, ['-c', 'import requests'], { windowsHide: true }).status !== 0) return t.skip('Python requests unavailable');
  const { request, options } = fixture(t, '');
  const target = path.join(options.root, 'ops-tools/market_job'); fs.mkdirSync(target);
  fs.copyFileSync(path.resolve(__dirname, '../ops-tools/market_job/trigger_bytedance_data_control.py'),
    path.join(target, 'trigger_bytedance_data_control.py'));
  request.tool = 'bytedance-control-trigger';
  request.args = ['--ids', '1,2', '--base-url', 'https://example.invalid/market-job', '--dry-run'];
  request.timeout_ms = 15000; options.program = python; delete options.prefix;
  const result = await executeTool(request, options);
  const receipt = JSON.parse(fs.readFileSync(path.join(result.directory, 'receipt.json')));
  assert.equal(result.status, 'SUCCEEDED'); assert.equal(result.verification, 'NOT_VERIFIED');
  assert.equal(receipt.status, 'dry-run'); assert.equal(receipt.request_count, 0);
  assert.deepEqual(receipt.rule_ids, ['1', '2']);
  assert.match(receipt.url, /DataControlSchedule%23process0:1_2$/);
  assert.match(result.command.source_sha256, /^[a-f0-9]{64}$/);
  assert.equal(result.context.case_id, 'C1');
});

test('client ROI refresh preview uses the configured admin and never submits', async t => {
  const python = process.env.PYTHON || (process.platform === 'win32' ? 'python' : 'python3');
  if (spawnSync(python, ['-c', 'import requests'], { windowsHide: true }).status !== 0) return t.skip('Python requests unavailable');
  const { request, options } = fixture(t, '');
  const target = path.join(options.root, 'ops-tools/market_admin');
  fs.mkdirSync(target, { recursive: true });
  for (const file of ['__init__.py', 'client.py', 'refresh_client_pre_roi.py']) {
    fs.copyFileSync(path.resolve(__dirname, '../ops-tools/market_admin', file), path.join(target, file));
  }
  request.tool = 'client-pre-roi-refresh';
  request.args = ['--dry-run'];
  request.timeout_ms = 15000;
  options.program = python;
  delete options.prefix;
  options.env = { MARKET_ADMIN_BASE_URL: 'https://example.invalid/market-admin' };
  const result = await executeTool(request, options);
  assert.equal(result.status, 'SUCCEEDED');
  const receipt = JSON.parse(fs.readFileSync(path.join(result.directory, 'receipt.json')));
  assert.equal(receipt.request_count, 0);
  assert.equal(receipt.status, 'dry-run');
  assert.match(receipt.url, /ClientPreRoiRefreshSchedule%23run$/);
});
