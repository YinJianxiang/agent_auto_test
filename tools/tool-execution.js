'use strict';
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');
const { spawn } = require('node:child_process');
const { StringDecoder } = require('node:string_decoder');
const { atomicWrite } = require('./atomic-write');
const store = require('./output-store');
// Tool names and business entrypoints belong to the independent tool package.
const catalog = require('../ops-tools/catalog.json');
const now = () => new Date().toISOString();
const hash = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
function hashFile(file) {
  const digest = crypto.createHash('sha256'), buffer = Buffer.alloc(1024 * 1024), fd = fs.openSync(file, 'r');
  try { let size; while ((size = fs.readSync(fd, buffer, 0, buffer.length, null))) digest.update(buffer.subarray(0, size)); }
  finally { fs.closeSync(fd); }
  return digest.digest('hex');
}
const esc = value => String(value ?? '').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
function redact(text, env) {
  for (const [key, value] of Object.entries(env)) {
    if (/token|secret|password|cookie|authorization|login_code|api.?key/i.test(key) && value?.length >= 4) text = text.split(value).join('[REDACTED]');
  }
  return text.replace(/((?:access_token|refresh_token|password|secret|cookie|authorization)["']?\s*[:=]\s*["']?)[^\s,"'}\r\n]+/gi, '$1[REDACTED]');
}
function validate(request, root, tools) {
  if (!request || !Object.hasOwn(tools, request.tool)) throw Error('UNKNOWN_TOOL');
  if (!Array.isArray(request.args) || request.args.length > 256 || request.args.some(s => typeof s !== 'string' || s.includes('\0') || s.length > 16000)) throw Error('STRING_ARGUMENT_ARRAY_REQUIRED');
  if (request.args.some(s => s === '--out' || s.startsWith('--out='))) throw Error('OUT_MANAGED_BY_EXECUTOR');
  for (const key of ['task_id', 'case_id', 'step_id']) if (typeof request.context?.[key] !== 'string' || !request.context[key].trim()) throw Error('CONTEXT_REQUIRED: ' + key);
  if (!Number.isInteger(request.timeout_ms) || request.timeout_ms < 1 || request.timeout_ms > 3600000) throw Error('TIMEOUT_REQUIRED_1_TO_3600000');
  const output = fs.realpathSync(path.join(root, 'output'));
  const requirement = fs.realpathSync(path.resolve(root, request.context.requirement_dir || ''));
  const relative = path.relative(output, requirement);
  if (!relative || relative.startsWith('..') || path.isAbsolute(relative) || path.dirname(relative) !== '.') throw Error('REQUIREMENT_DIRECTORY_REQUIRED_UNDER_OUTPUT');
  return requirement;
}
function renderCall(dir, record) {
  const links = ['invocation.json', 'events.jsonl', 'stdout.log', 'stderr.log', 'receipt.json'].filter(f => fs.existsSync(path.join(dir, f)));
  atomicWrite(path.join(dir, 'index.html'), `<!doctype html><meta charset="utf-8"><title>工具调用</title><style>body{font:16px/1.6 system-ui;max-width:1000px;margin:32px auto}pre{white-space:pre-wrap;overflow-wrap:anywhere}</style><h1>${esc(record.tool)} · ${esc(record.status)}</h1><p>任务 ${esc(record.context.task_id)} / 用例 ${esc(record.context.case_id)} / 步骤 ${esc(record.context.step_id)}</p><p>业务验证：待核验。退出成功不代表用例通过；中断后先核对远端结果。</p><p>${links.map(f => `<a href="${f}">${f}</a>`).join(' · ')}</p><pre>${esc(JSON.stringify(record, null, 2))}</pre>`);
}
function renderIndex(base) {
  const calls = fs.readdirSync(base, { withFileTypes: true }).filter(e => e.isDirectory()).flatMap(e => {
    const file = path.join(base, e.name, 'invocation.json');
    return fs.existsSync(file) ? [{ dir: e.name, ...JSON.parse(fs.readFileSync(file, 'utf8')) }] : [];
  }).sort((a, b) => b.started_at.localeCompare(a.started_at));
  atomicWrite(path.join(base, 'index.html'), `<!doctype html><meta charset="utf-8"><title>独立工具调用</title><h1>独立工具调用</h1><p>以下为工具执行记录，不计为业务验收通过。关联ID由调用者声明。</p><table border="1" cellpadding="8"><tr><th>时间</th><th>任务 / 用例 / 步骤</th><th>工具</th><th>状态</th><th>证据</th></tr>${calls.map(c => `<tr><td>${esc(c.started_at)}</td><td>${esc(c.context.task_id)} / ${esc(c.context.case_id)} / ${esc(c.context.step_id)}</td><td>${esc(c.tool)}</td><td>${esc(c.status)}</td><td><a href="${encodeURIComponent(c.dir)}/index.html">调用过程</a></td></tr>`).join('')}</table>`);
}
async function executeTool(request, options = {}) {
  const root = options.root || store.ROOT, tools = options.catalog || catalog;
  const requirement = validate(request, root, tools);
  options.signal?.throwIfAborted();
  const base = path.join(requirement, '02-analysis', 'tool-calls');
  fs.mkdirSync(base, { recursive: true });
  if (fs.realpathSync(base) !== path.resolve(base)) throw Error('TOOL_OUTPUT_MUST_NOT_BE_LINK');
  const dir = store.allocate(base, 'call-'), env = { ...process.env, ...options.env, PYTHONUTF8: '1', ELECTRON_RUN_AS_NODE: '1' };
  const definition = tools[request.tool];
  const receipt = path.join(dir, 'receipt.json');
  const program = options.program || process.env.PYTHON || (process.platform === 'win32' ? 'python' : 'python3');
  const args = [...(options.prefix || ['-m', definition.module]), ...request.args, '--out', receipt];
  const cwd = options.cwd || path.join(root, 'ops-tools');
  const moduleFile = path.join(root, 'ops-tools', ...definition.module.split('.')) + '.py';
  const inputs = (definition.input_files || []).flatMap(flag => {
    const index = request.args.indexOf(flag), joined = request.args.find(s => s.startsWith(flag + '='));
    const value = index >= 0 ? request.args[index + 1] : joined?.slice(flag.length + 1);
    if (!value) return [];
    const file = path.resolve(cwd, value);
    return [{ flag, file, sha256: fs.existsSync(file) && fs.statSync(file).isFile() ? hashFile(file) : null }];
  });
  const record = JSON.parse(redact(JSON.stringify({ version: 1, call_id: path.basename(dir), tool: request.tool,
    context: request.context, association: 'caller-declared', args: request.args, guide: definition.guide,
    command: { program, args, cwd, module: definition.module, source_sha256: fs.existsSync(moduleFile) ? hash(fs.readFileSync(moduleFile)) : null }, inputs,
    timeout_ms: request.timeout_ms, request_sha256: hash(JSON.stringify(request)), started_at: now(),
    status: 'IN_PROGRESS', verification: 'NOT_VERIFIED', exit_code: null, signal: null }), env));
  const save = () => { atomicWrite(path.join(dir, 'invocation.json'), JSON.stringify(record, null, 2) + '\n'); renderCall(dir, record); };
  const event = (phase, fields = {}) => fs.appendFileSync(path.join(dir, 'events.jsonl'), JSON.stringify({ at: now(), phase, ...fields }) + '\n');
  save(); event('start'); renderIndex(base);
  let child, reason, timer;
  const stop = why => {
    if (reason) return;
    reason = why; event(why);
    if (!child?.pid) return;
    if (process.platform === 'win32') {
      spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' }).on('error', () => child.kill());
    } else {
      try { process.kill(-child.pid, 'SIGKILL'); } catch { child.kill('SIGKILL'); }
    }
  };
  const abort = () => stop('CANCELLED');
  try {
    await new Promise(resolve => {
      child = spawn(program, args, { cwd, env, shell: false, windowsHide: true,
        detached: process.platform !== 'win32', stdio: ['ignore', 'pipe', 'pipe'] });
      record.pid = child.pid || null; save();
      const flushers = [];
      for (const [name, stream] of [['stdout', child.stdout], ['stderr', child.stderr]]) {
        const file = path.join(dir, name + '.log'), decoder = new StringDecoder('utf8'); let pending = '';
        fs.writeFileSync(file, '');
        stream.on('data', chunk => {
          pending += decoder.write(chunk);
          const index = pending.lastIndexOf('\n');
          if (index >= 0) { fs.appendFileSync(file, redact(pending.slice(0, index + 1), env)); pending = pending.slice(index + 1); }
        });
        flushers.push(() => fs.appendFileSync(file, redact(pending + decoder.end(), env)));
      }
      child.once('error', error => { record.error_code = error.code || 'SPAWN_ERROR'; reason ||= 'START_FAILED'; });
      child.once('close', (code, signal) => {
        clearTimeout(timer); options.signal?.removeEventListener('abort', abort);
        flushers.forEach(flush => flush());
        record.exit_code = code; record.signal = signal;
        record.status = reason || (code === 0 ? 'SUCCEEDED' : 'FAILED'); resolve();
      });
      timer = setTimeout(() => stop('TIMED_OUT'), request.timeout_ms);
      options.signal?.addEventListener('abort', abort, { once: true });
      if (options.signal?.aborted) abort();
    });
  } finally {
    clearTimeout(timer); options.signal?.removeEventListener('abort', abort);
    record.finished_at = now();
    record.reconciliation_required = ['TIMED_OUT', 'CANCELLED', 'IN_PROGRESS'].includes(record.status);
    record.artifacts = ['stdout.log', 'stderr.log', 'events.jsonl', 'receipt.json'].filter(f => fs.existsSync(path.join(dir, f)))
      .map(file => ({ file, sha256: hash(fs.readFileSync(path.join(dir, file))) }));
    event('finish', { status: record.status, exit_code: record.exit_code });
    // finish事件写入后再计算摘要。
    record.artifacts.forEach(item => { item.sha256 = hash(fs.readFileSync(path.join(dir, item.file))); });
    save(); renderIndex(base);
    if (root === store.ROOT) {
      const item = store.owner(requirement);
      if (item) {
        try { require('./output-report').rebuildRequirement(item); }
        catch (error) { record.report_refresh_error = error.code || 'REPORT_REFRESH_FAILED'; save(); }
      }
    }
  }
  return { ...record, directory: dir, invocation_file: path.join(dir, 'invocation.json'), report_file: path.join(dir, 'index.html') };
}
module.exports = { executeTool, catalog, renderIndex };
