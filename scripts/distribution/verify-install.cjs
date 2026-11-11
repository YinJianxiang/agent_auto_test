'use strict';
// Cold install outside the source tree so source node_modules cannot mask missing files.
const fs = require('node:fs'), path = require('node:path'), os = require('node:os');
const { execFileSync } = require('node:child_process');
const { pathToFileURL } = require('node:url');
const root = path.resolve(__dirname, '../..');
async function main() {
  const cli = process.argv.slice(2), index = cli.indexOf('--archive');
  const release = index >= 0 ? { archive: path.resolve(cli[index + 1]) } : JSON.parse(execFileSync(process.execPath, [path.join(__dirname, 'build-plugin.cjs')], { cwd: root, encoding: 'utf8', windowsHide: true }));
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-auto-test-cold-'));
  const npm = process.env.npm_execpath || path.join(path.dirname(process.execPath), 'node_modules/npm/bin/npm-cli.js');
  fs.writeFileSync(path.join(base, 'package.json'), JSON.stringify({ name: 'auto-test-cold-install', private: true }));
  execFileSync(process.execPath, [npm, 'install', '--ignore-scripts', '--no-audit', '--no-fund', release.archive], { cwd: base, encoding: 'utf8', windowsHide: true, timeout: 240000 });
  const pluginRoot = path.join(base, 'node_modules/@agent-auto-test/dsh');
  const plugin = await import(pathToFileURL(path.join(pluginRoot, 'lib/index.mjs')));
  const tools = new Map(); plugin.apply({ tools: { register: tool => tools.set(tool.name, tool) } });
  const workspace = path.join(base, 'workspace with spaces'); fs.mkdirSync(workspace);
  const exec = { agent: { session: { header: { cwd: workspace } } }, signal: new AbortController().signal };
  const setup = JSON.parse(await tools.get('auto_test_setup').execute({}, exec));
  if (!setup.ready) throw Error('COLD_SETUP_FAILED:' + JSON.stringify(setup.results));
  const guide = JSON.parse(await tools.get('auto_test_guide').execute({ topic: 'workflow' }, exec));
  if (!guide.text.includes('preflight')) throw Error('WORKFLOW_GUIDE_NOT_AVAILABLE');
  const invoke = async (command, args) => {
    const result = JSON.parse(await tools.get('auto_test_command').execute({ command, args }, exec));
    if (result.exit_code !== 0) throw Error(command + '_FAILED:' + result.output);
    return result;
  };
  const demo = await invoke('demo', []), demoResult = JSON.parse(demo.output);
  if (demoResult.result?.summary?.outcome !== 'PASS') throw Error('BROWSER_DEMO_DID_NOT_PASS');
  const report = fs.realpathSync(demoResult.report_file), output = fs.realpathSync(path.join(workspace, 'output'));
  const relativeReport = path.relative(output, report);
  if (relativeReport.startsWith('..') || path.isAbsolute(relativeReport)) throw Error('REPORT_NOT_IN_SESSION_OUTPUT');
  const sync = await invoke('account-sync', ['--help']);
  const job = await invoke('job-standard', ['--help']);
  const help = await invoke('agent', ['help']);
  const receipt = { at: new Date().toISOString(), archive: release.archive, base, workspace, tools: [...tools.keys()], core_ready: setup.ready, browser_outcome: 'PASS', report, account_sync_import: sync.exit_code === 0, standard_job_import: job.exit_code === 0, agent_cli: help.exit_code === 0, note: 'Isolated package installation and real local Chromium; no business creation or DWS login, no model decision claim.' };
  const out = path.join(root, '.artifacts/distribution-verification'); fs.mkdirSync(out, { recursive: true });
  const file = path.join(out, 'cold-install-' + Date.now() + '.json'); fs.writeFileSync(file, JSON.stringify(receipt, null, 2));
  console.log(JSON.stringify({ ...receipt, receipt: file }, null, 2));
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
