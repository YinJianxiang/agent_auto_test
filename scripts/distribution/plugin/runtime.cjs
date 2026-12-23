'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawn } = require('node:child_process');
const PACKAGE_ROOT = path.resolve(__dirname, '..');
const OWNER = '@agent-auto-test/dsh';
const COMMANDS = {
  agent: 'tools/agent-workflow-cli.js', acceptance: 'tools/acceptance-cli.js',
  requirements: 'tools/requirement-cli.js', cases: 'tools/case-cli.js',
  tasks: 'tools/test-task-cli.js', runs: 'tools/run-cli.js', execute: 'tools/playwright-cli.js',
  resources: 'tools/resource-cli.js', fixtures: 'tools/fixture-cli.js', experience: 'tools/experience-cli.js',
  'code-assist': 'tools/code-assist-cli.js', 'generate-cases': 'tools/case-generator.js',
  knowledge: 'tools/business-knowledge.js', sources: 'tools/source-intelligence.js',
  'current-report': 'tools/current-report.js', 'allure-report': 'tools/allure-report.js',
  'rules-review': 'tools/rule-trace.js', 'notify-dingtalk': 'tools/dingtalk-report.js',
  doctor: 'distribution/doctor.cjs', demo: 'distribution/demo.cjs',
  'account-sync': 'market_admin.sync_accounts',
  'material-upload': 'market_admin.upload_material',
  tool: 'tools/tool-execution-cli.js',
  'job-standard': 'market_job.trigger_standard_zhiqing_auto_delivery',
  'job-personal': 'market_job.trigger_personal_auto_delivery',
  'job-account-classify': 'market_job.trigger_account_classify',
};
const GUIDES = {
  workflow: 'skills/agent-workflow/SKILL.md', acceptance: 'skills/acceptance-workflow/SKILL.md',
  requirements: 'skills/requirement-document/SKILL.md', 'test-data': 'skills/test-data/SKILL.md',
  configuration: '.env.example', installation: 'README.md', operations: 'ops-tools/README.md',
  'tool-execution': 'docs/runtime/tool-execution.md',
  knowledge: 'docs/knowledge.md', 'case-templates': 'docs/case-templates/README.md',
  ...Object.fromEntries(['control','batch-creation','dashboard','material','asset','ai'].map(name => [`${name}-testing`, `skills/${name}-testing/SKILL.md`])),
};
const sha = value => crypto.createHash('sha256').update(value).digest('hex');
function sessionRoot(exec) {
  const cwd = exec?.agent?.session?.header?.cwd;
  if (!cwd || !path.isAbsolute(cwd)) throw Error('ACTIVE_DSH_WORKSPACE_REQUIRED');
  const real = fs.realpathSync(cwd);
  if (!fs.statSync(real).isDirectory()) throw Error('WORKSPACE_DIRECTORY_REQUIRED');
  return real;
}
function inside(root, relative) {
  if (typeof relative !== 'string' || path.isAbsolute(relative)) throw Error('INVALID_PACKAGE_PATH');
  const full = path.resolve(root, relative), rel = path.relative(root, full);
  if (!rel || rel === '..' || rel.startsWith('..' + path.sep)) throw Error('PATH_OUTSIDE_PACKAGE');
  return full;
}
function ensureDirectory(dir) {
  if (fs.existsSync(dir) && fs.lstatSync(dir).isSymbolicLink()) throw Error('INSTALL_DIRECTORY_MUST_NOT_BE_LINK');
  fs.mkdirSync(dir, { recursive: true });
}
function linkDirectory(target, link) {
  if (fs.existsSync(link)) {
    if (fs.realpathSync(link) !== fs.realpathSync(target)) throw Error('INSTALL_LINK_CONFLICT');
    return;
  }
  fs.symlinkSync(target, link, process.platform === 'win32' ? 'junction' : 'dir');
}
function installWorkspace(workspace, packageRoot = PACKAGE_ROOT) {
  workspace = fs.realpathSync(workspace);
  const source = path.join(packageRoot, 'engine');
  const manifestBytes = fs.readFileSync(path.join(source, 'release-manifest.json'));
  const manifest = JSON.parse(manifestBytes), fingerprint = sha(JSON.stringify(manifest.files));
  const state = path.join(workspace, '.test-workbench');
  ensureDirectory(state);
  const engine = path.join(state, 'agent-auto-test'), marker = path.join(engine, '.dsh-install.json');
  if (fs.existsSync(engine)) {
    if (fs.lstatSync(engine).isSymbolicLink() || !fs.existsSync(marker)) throw Error('UNOWNED_ENGINE_DIRECTORY');
    const installed = JSON.parse(fs.readFileSync(marker, 'utf8'));
    if (installed.owner !== OWNER || installed.workspace !== workspace) throw Error('ENGINE_OWNER_MISMATCH');
    if (installed.fingerprint !== fingerprint) throw Error('ENGINE_VERSION_CHANGED: keep this workspace and migrate with a new installation; existing configuration and evidence were preserved');
    for (const entry of manifest.files.filter(e => /^(tools|core)\//.test(e.file))) {
      if (sha(fs.readFileSync(inside(engine, entry.file))) !== entry.sha256) throw Error('INSTALLED_ENGINE_CHANGED');
    }
    return { workspace, engine, output: path.join(workspace, 'output'), installed: false };
  }
  const temporary = path.join(state, '.agent-auto-test-install-' + crypto.randomUUID());
  fs.mkdirSync(temporary);
  try {
    for (const entry of manifest.files) {
      const file = inside(source, entry.file), bytes = fs.readFileSync(file);
      if (fs.lstatSync(file).isSymbolicLink() || sha(bytes) !== entry.sha256) throw Error('PACKAGE_INTEGRITY_FAILED:' + entry.file);
      const dest = inside(temporary, entry.file);
      fs.mkdirSync(path.dirname(dest), { recursive: true }); fs.writeFileSync(dest, bytes);
    }
    fs.writeFileSync(path.join(temporary, 'release-manifest.json'), manifestBytes);
    const dependencies = Object.keys(require(path.join(packageRoot, 'package.json')).dependencies || {});
    fs.mkdirSync(path.join(temporary, 'node_modules'));
    for (const name of dependencies) {
      const dep = path.dirname(require.resolve(name + '/package.json', { paths: [packageRoot] }));
      linkDirectory(dep, path.join(temporary, 'node_modules', name));
    }
    const output = path.join(workspace, 'output'); ensureDirectory(output);
    linkDirectory(output, path.join(temporary, 'output'));
    fs.writeFileSync(path.join(temporary, '.dsh-install.json'), JSON.stringify({ owner: OWNER, workspace, fingerprint }, null, 2));
    fs.renameSync(temporary, engine);
  } catch (error) {
    const rel = path.relative(state, temporary);
    if (rel && !rel.startsWith('..') && !path.isAbsolute(rel)) fs.rmSync(temporary, { recursive: true, force: true });
    throw error;
  }
  return { workspace, engine, output: path.join(workspace, 'output'), installed: true };
}
function redact(text, environment) {
  for (const [key, value] of Object.entries(environment)) {
    if (/token|secret|password|cookie|api.?key/i.test(key) && value?.length >= 4) text = text.split(value).join('[REDACTED]');
  }
  return text.replace(/((?:access_token|refresh_token|utoken|password|secret)["']?\s*[:=]\s*["'])[^"'\r\n]+/gi, '$1[REDACTED]');
}
function run(program, args, cwd, signal, environment = process.env) {
  signal?.throwIfAborted();
  return new Promise((resolve, reject) => {
    const logs = path.join(cwd, '.test-workbench', 'plugin-logs'); fs.mkdirSync(logs, { recursive: true });
    const logFile = path.join(logs, crypto.randomUUID() + '.log');
    const log = fs.createWriteStream(logFile); let tail = '', aborted = false;
    const child = spawn(program, args, { cwd, shell: false, windowsHide: true, env: { ...environment, ELECTRON_RUN_AS_NODE: '1', PYTHONUTF8: '1' }, stdio: ['ignore', 'pipe', 'pipe'] });
    const append = chunk => { const text = chunk.toString('utf8'); log.write(text); tail = (tail + text).slice(-16000); };
    child.stdout.on('data', append); child.stderr.on('data', append);
    const abort = () => {
      aborted = true;
      if (child.pid && process.platform === 'win32') spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' }).on('error', () => child.kill());
      else child.kill('SIGTERM');
    };
    signal?.addEventListener('abort', abort, { once: true });
    child.once('error', error => { signal?.removeEventListener('abort', abort); log.end(); reject(error); });
    child.once('close', (code, killedBy) => {
      signal?.removeEventListener('abort', abort);
      log.end(() => {
        if (aborted) return reject(Error('COMMAND_CANCELLED: preserve the Run and reconcile before retrying'));
        resolve({ exit_code: code, signal: killedBy, log_file: logFile, output: redact(tail, environment) });
      });
    });
  });
}
function pythonFile(engine) { return path.join(engine, '.test-workbench', 'python', process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python'); }
async function ensurePython(engine, signal) {
  const python = pythonFile(engine);
  if (fs.existsSync(python) && (await run(python, ['-c', 'import requests'], engine, signal)).exit_code === 0) return python;
  const bundled = path.join(path.dirname(process.execPath), 'resources/runtime/primary-runtime/dependencies/python/python.exe');
  const candidates = [...new Set([process.env.PYTHON, fs.existsSync(bundled) ? bundled : '', process.platform === 'win32' ? 'python' : 'python3'].filter(Boolean))];
  let base;
  for (const candidate of candidates) {
    try { if ((await run(candidate, ['-c', 'import sys;sys.exit(0 if sys.version_info >= (3,10) else 1)'], engine, signal)).exit_code === 0) { base = candidate; break; } }
    catch (error) { signal?.throwIfAborted(); if (error.code !== 'ENOENT') throw error; }
  }
  if (!base) throw Error('PYTHON_3_10_REQUIRED: configure PYTHON or install Python');
  if (!fs.existsSync(python)) {
    const created = await run(base, ['-m', 'venv', path.dirname(path.dirname(python))], engine, signal);
    if (created.exit_code !== 0) throw Error('PYTHON_VENV_FAILED: ' + created.output);
  }
  const installed = await run(python, ['-m', 'pip', 'install', '-r', path.join(engine, 'requirements.txt')], engine, signal);
  if (installed.exit_code !== 0) throw Error('PYTHON_DEPENDENCIES_FAILED: ' + installed.output);
  return python;
}
async function executeCommand(installed, command, args, signal) {
  if (!Object.hasOwn(COMMANDS, command)) throw Error('UNKNOWN_AUTO_TEST_COMMAND');
  if (!Array.isArray(args) || args.length > 256 || args.some(s => typeof s !== 'string' || s.includes('\0') || s.length > 16000)) throw Error('STRING_ARGUMENT_ARRAY_REQUIRED');
  if (command === 'tool' && args[0] === 'run') {
    if (args.length !== 3 || args[1] !== '--input') throw Error('TOOL_REQUEST_FILE_REQUIRED');
    const request = JSON.parse(fs.readFileSync(path.resolve(installed.engine, args[2]), 'utf8').replace(/^\uFEFF/, ''));
    const python = await ensurePython(installed.engine, signal);
    const result = await require(path.join(installed.engine, 'tools/tool-execution.js')).executeTool(request, { program: python, signal });
    return { ...result, tool_exit_code: result.exit_code, exit_code: result.status === 'SUCCEEDED' ? 0 : 2 };
  }
  if (command === 'account-sync' || command === 'material-upload' || command.startsWith('job-')) {
    const python = await ensurePython(installed.engine, signal);
    return run(python, ['-m', COMMANDS[command], ...args], path.join(installed.engine, 'ops-tools'), signal);
  }
  const python = pythonFile(installed.engine);
  const environment = { ...process.env, ...(fs.existsSync(python) ? { PYTHON: python } : {}) };
  return run(process.execPath, [path.join(installed.engine, COMMANDS[command]), ...args], installed.engine, signal, environment);
}
const textOutput = { schema: { type: 'string' }, render: (_args, value) => [{ type: 'text', text: String(value) }] };
function createTools(packageRoot = PACKAGE_ROOT) {
  const prepare = exec => { exec.signal?.throwIfAborted(); return installWorkspace(sessionRoot(exec), packageRoot); };
  return [
    { name: 'auto_test_setup', description: '安装并检查当前DSH会话的测试工具。用户要求测试需求、继续测试或执行冒烟时先调用。自动准备引擎、Chromium和Python依赖；业务地址、账号、数据库和DWS登录在返回的本地配置路径设置。报告写入当前工作目录output。',
      parameters: { type: 'object', additionalProperties: false, properties: { browser: { type: 'boolean', default: true }, python: { type: 'boolean', default: true } } }, output: textOutput, timeoutMs: 900000,
      async execute(args, exec) {
        const installed = prepare(exec), results = {};
        if (args.browser !== false) {
          const playwright = path.dirname(require.resolve('playwright/package.json', { paths: [packageRoot] }));
          results.browser = await run(process.execPath, [path.join(playwright, 'cli.js'), 'install', 'chromium'], installed.engine, exec.signal);
        }
        if (args.python !== false) results.python = await ensurePython(installed.engine, exec.signal);
        results.doctor = await executeCommand(installed, 'doctor', [], exec.signal);
        return JSON.stringify({ ...installed, ready: results.doctor.exit_code === 0 && (!results.browser || results.browser.exit_code === 0), configuration: path.join(installed.engine, '.env'), configuration_example: path.join(installed.engine, '.env.example'), guide: 'auto_test_guide topic=workflow', results });
      } },
    { name: 'auto_test_guide', description: '读取已安装测试工具的阶段指引。需求测试和继续执行读workflow；匹配需求先冒烟再全量读acceptance；读取文档读requirements；造数或换素材读test-data；刷账户和触发任务读operations。根据原需求、真实页面和证据推进，缺数据时保留未验证。',
      parameters: { type: 'object', additionalProperties: false, properties: { topic: { type: 'string', enum: Object.keys(GUIDES) } }, required: ['topic'] }, output: textOutput,
      async execute(args, exec) { const installed = prepare(exec); if (!Object.hasOwn(GUIDES, args.topic)) throw Error('UNKNOWN_GUIDE'); const file = path.join(installed.engine, GUIDES[args.topic]); return JSON.stringify({ file, engine_workspace: installed.engine, text: fs.readFileSync(file, 'utf8') }); } },
    { name: 'auto_test_command', description: '执行当前工作区的测试CLI。command选择能力，args为逐项参数数组（非shell命令）。先按guide完成规则和数据审阅，再用agent init/next/record/preflight/execute；原样使用返回路径。account-sync为刷账户工具，job-standard为标准智擎任务。只执行用户授权范围；失败先核对Run和最终记录，修正失效输入后建新Run，避免重复创建。',
      parameters: { type: 'object', additionalProperties: false, properties: { command: { type: 'string', enum: Object.keys(COMMANDS) }, args: { type: 'array', items: { type: 'string' }, default: [] } }, required: ['command'] }, output: textOutput, timeoutMs: 900000,
      async execute(args, exec) { const installed = prepare(exec); return JSON.stringify({ engine_workspace: installed.engine, ...await executeCommand(installed, args.command, args.args || [], exec.signal) }); } },
  ];
}
module.exports = { createTools, installWorkspace, executeCommand, run, COMMANDS, GUIDES };
