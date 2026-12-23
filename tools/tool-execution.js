'use strict';
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');
const { spawn } = require('node:child_process');
const { StringDecoder } = require('node:string_decoder');
const { atomicWrite } = require('./atomic-write');
const { AsyncLocalStorage } = require('node:async_hooks');
const { measure, withPerformance } = require('./execution-performance');
const batches = new AsyncLocalStorage();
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
  return requirementDir(root, request.context.requirement_dir);
}
function requirementDir(root, directory) {
  const local = path.resolve(root) === store.ROOT;
  const output = fs.realpathSync(local ? store.OUTPUT : path.join(root, 'output'));
  const requested = path.resolve(root, directory || '');
  const resolved = local ? store.resolve(requested) : requested;
  const requirement = fs.realpathSync(resolved);
  const relative = path.relative(output, requirement);
  const parts = relative.split(path.sep);
  const valid = parts[0] === store.categories.requirement
    ? parts.length === 3 && /^\d{4}-(0[1-9]|1[0-2])$/.test(parts[1])
    : Object.values(store.categories).includes(parts[0]) ? parts.length === 2 : parts.length === 1;
  if (!valid || !relative || relative.startsWith('..') || path.isAbsolute(relative) || !fs.statSync(requirement).isDirectory()) throw Error('REQUIREMENT_DIRECTORY_REQUIRED_UNDER_OUTPUT');
  return requirement;
}
function renderCall(dir, record) {
  const links = ['invocation.json', 'events.jsonl', 'stdout.log', 'stderr.log', 'receipt.json'].filter(f => fs.existsSync(path.join(dir, f)));
  atomicWrite(path.join(dir, 'index.html'), `<!doctype html><meta charset="utf-8"><title>工具调用</title><style>body{font:16px/1.6 system-ui;max-width:1000px;margin:32px auto}pre{white-space:pre-wrap;overflow-wrap:anywhere}</style><h1>${esc(record.tool)} · ${esc(record.status)}</h1><p>任务 ${esc(record.context.task_id)} / 用例 ${esc(record.context.case_id)} / 步骤 ${esc(record.context.step_id)}</p><p>业务验证：待核验。退出成功不代表用例通过；中断后先核对远端结果。</p><p>${links.map(f => `<a href="${f}">${f}</a>`).join(' · ')}</p><pre>${esc(JSON.stringify(record, null, 2))}</pre>`);
}
function renderIndex(base) {
  const calls = fs.readdirSync(base, { withFileTypes: true }).filter(e => e.isDirectory()).flatMap(e => {
    const file = path.join(base, e.name, 'invocation.json');
    if (!fs.lstatSync(file, { throwIfNoEntry:false })?.isFile()) return [];
    const invocation = JSON.parse(fs.readFileSync(file, 'utf8'));
    const { started_at, context, tool, status } = invocation;
    // A hard stop between the durable pre-spawn record and PID update can leave
    // this derived page missing. Never change the invocation or infer completion.
    if (status === 'IN_PROGRESS' && !fs.existsSync(path.join(base,e.name,'index.html'))) renderCall(path.dirname(file),invocation);
    return [{ dir: e.name, started_at, context, tool, status }];
  }).sort((a, b) => b.started_at.localeCompare(a.started_at));
  atomicWrite(path.join(base, 'index.html'), `<!doctype html><meta charset="utf-8"><title>独立工具调用</title><h1>独立工具调用</h1><p>以下为工具执行记录，不计为业务验收通过。关联ID由调用者声明。</p><table border="1" cellpadding="8"><tr><th>时间</th><th>任务 / 用例 / 步骤</th><th>工具</th><th>状态</th><th>证据</th></tr>${calls.map(c => `<tr><td>${esc(c.started_at)}</td><td>${esc(c.context.task_id)} / ${esc(c.context.case_id)} / ${esc(c.context.step_id)}</td><td>${esc(c.tool)}</td><td>${esc(c.status)}</td><td><a href="${encodeURIComponent(c.dir)}/index.html">调用过程</a></td></tr>`).join('')}</table>`);
}
function callsDirectory(requirement, create) {
  const base = store.area(requirement, 'analysis', 'tool-calls');
  // Check each existing ancestor before creating descendants, including junctions.
  let current = requirement;
  for (const part of path.relative(requirement, base).split(path.sep)) {
    current = path.join(current, part);
    if (!fs.existsSync(current)) {
      if (!create) return;
      fs.mkdirSync(current, { recursive:true });
    }
    if (fs.realpathSync(current) !== current) throw Error('TOOL_OUTPUT_MUST_NOT_BE_LINK');
  }
  return base;
}
const pendingFile = base => path.join(base, '.reports-pending');
function markPending(base) { atomicWrite(pendingFile(base), crypto.randomUUID()); }

// A flush reads existing evidence only. Never infer a final status or replay a request.
function flushToolReports(directory, { root = store.ROOT, refreshRequirement = true } = {}) {
  const requirement = requirementDir(root, directory);
  const base = callsDirectory(requirement, false);
  if (!base) return { refreshed:false };
  const pending = pendingFile(base);
  const generation = fs.lstatSync(pending, { throwIfNoEntry:false })?.isFile() && fs.readFileSync(pending, 'utf8');
  measure('index.refresh', () => renderIndex(base));
  if (refreshRequirement && path.resolve(root) === store.ROOT) {
    const item = store.owner(requirement);
    if (item) measure('report.generate', () => require('./output-report').rebuildRequirement(item, { toolsCurrent:true }));
  }
  if (generation && fs.existsSync(pending) && fs.readFileSync(pending, 'utf8') === generation) fs.unlinkSync(pending);
  return { refreshed:true, index_file:path.join(base, 'index.html') };
}

async function withToolBatch(runDir, fn, { refreshRequirement = true } = {}) {
  if (batches.getStore()) return fn();
  const batch = { runDir, entries:new Map() };
  return withPerformance(runDir, null, async () => {
    let failed = false;
    try { return await batches.run(batch, fn); }
    catch (error) { failed = true; throw error; }
    finally {
      const errors = [];
      for (const { root, requirement } of batch.entries.values()) {
        try { flushToolReports(requirement, { root, refreshRequirement }); }
        catch (error) { errors.push(error); }
      }
      if (errors.length && !failed) throw new AggregateError(errors, 'TOOL_REPORT_REFRESH_FAILED: flush reports only; do not retry tools');
      if (errors.length) process.emitWarning('TOOL_REPORT_REFRESH_FAILED');
    }
  });
}

async function executeTool(request, options = {}) {
  const root = path.resolve(options.root || store.ROOT), tools = options.catalog || catalog;
  const batch = batches.getStore();
  let runDir = options.runDir || batch?.runDir;
  const runId = request?.context?.run_id;
  if (!runDir && root === store.ROOT && typeof runId === 'string' && Object.hasOwn(store.registry().runs, runId)) {
    const requirement = requirementDir(root, request.context.requirement_dir);
    const runFile = store.resolve(store.registry().runs[runId]);
    // Stale registry entries must not block an otherwise valid tool request. Do not
    // follow a caller-supplied ID to a different requirement or a redirected log.
    const runs = store.area(requirement, 'runs');
    if (fs.existsSync(runFile)) {
      const target = path.dirname(fs.realpathSync(runFile));
      const log = fs.lstatSync(path.join(target,'performance.jsonl'), { throwIfNoEntry:false });
      if (target.startsWith(runs + path.sep) && (!log || log.isFile())) runDir = target;
    }
  }
  return withPerformance(runDir, request?.context?.case_id, () => {
    const requirement = measure('tool.validation', () => validate(request, root, tools));
    options.signal?.throwIfAborted();
    return invoke(request, options, root, tools, requirement, batch);
  });
}
async function invoke(request, options, root, tools, requirement, batch) {
  const base = callsDirectory(requirement, true);
  if (batch && !batch.entries.has(base)) batch.entries.set(base, { root, requirement, allocate:store.allocator(base, 'call-') });
  const deferred = !!batch || options.deferReports === true;
  const dir = batch ? batch.entries.get(base).allocate() : store.allocate(base, 'call-');
  const env = { ...process.env, ...options.env, PYTHONUTF8: '1', ELECTRON_RUN_AS_NODE: '1' };
  const definition = tools[request.tool];
  const receipt = path.join(dir, 'receipt.json');
  const program = options.program || process.env.PYTHON || (process.platform === 'win32' ? 'python' : 'python3');
  const cwd = options.cwd || path.join(root, 'ops-tools');
  const localArgs = [...request.args];
  const moduleFile = path.join(root, 'ops-tools', ...definition.module.split('.')) + '.py';
  const inputs = (definition.input_files || []).flatMap(flag => {
    const index = request.args.indexOf(flag), joined = request.args.find(s => s.startsWith(flag + '='));
    const value = index >= 0 ? request.args[index + 1] : joined?.slice(flag.length + 1);
    if (!value) return [];
    const requested = path.resolve(cwd, value);
    const file = path.resolve(root) === store.ROOT ? store.resolve(requested) : requested;
    if (file !== requested) {
      if (index >= 0) localArgs[index + 1] = file;
      else localArgs[localArgs.indexOf(joined)] = flag + '=' + file;
    }
    return [{ flag, file, sha256: fs.existsSync(file) && fs.statSync(file).isFile() ? hashFile(file) : null }];
  });
  const args = [...(options.prefix || ['-m', definition.module]), ...localArgs, '--out', receipt];
  const record = JSON.parse(redact(JSON.stringify({ version: 1, call_id: path.basename(dir), tool: request.tool,
    context: request.context, association: 'caller-declared', args: request.args, guide: definition.guide,
    command: { program, args, cwd, module: definition.module, source_sha256: fs.existsSync(moduleFile) ? hash(fs.readFileSync(moduleFile)) : null }, inputs,
    timeout_ms: request.timeout_ms, request_sha256: hash(JSON.stringify(request)), started_at: now(),
    status: 'IN_PROGRESS', verification: 'NOT_VERIFIED', exit_code: null, signal: null }), env));
  const saveRecord = () => atomicWrite(path.join(dir, 'invocation.json'), JSON.stringify(record, null, 2) + '\n');
  const save = () => { saveRecord(); renderCall(dir, record); };
  const event = (phase, fields = {}) => fs.appendFileSync(path.join(dir, 'events.jsonl'), JSON.stringify({ at: now(), phase, ...fields }) + '\n');
  measure('evidence.persist', () => {
    if (deferred && !fs.existsSync(pendingFile(base))) markPending(base);
    // The pre-spawn evidence must be durable. Defer only its redundant HTML copy
    // until the subsequent PID update; no batch index points at it yet.
    if (deferred) saveRecord(); else save();
    event('start');
  });
  if (!deferred) measure('index.refresh', () => renderIndex(base));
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
    await measure('tool.process', () => new Promise(resolve => {
      child = spawn(program, args, { cwd, env, shell: false, windowsHide: true,
        detached: process.platform !== 'win32', stdio: ['ignore', 'pipe', 'pipe'] });
      record.pid = child.pid || null;
      measure('evidence.persist', save);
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
    }));
  } finally {
    clearTimeout(timer); options.signal?.removeEventListener('abort', abort);
    record.finished_at = now();
    record.reconciliation_required = ['TIMED_OUT', 'CANCELLED', 'IN_PROGRESS'].includes(record.status);
    measure('evidence.persist', () => {
      event('finish', { status: record.status, exit_code: record.exit_code });
      record.artifacts = ['stdout.log', 'stderr.log', 'events.jsonl', 'receipt.json'].filter(f => fs.existsSync(path.join(dir, f)))
        .map(file => ({ file, sha256: hash(fs.readFileSync(path.join(dir, file))) }));
      save();
      // A concurrent refresh may already have consumed the IN_PROGRESS marker.
      if (deferred) markPending(base);
    });
    if (!deferred) {
      try { flushToolReports(requirement, { root }); }
      catch (error) { record.report_refresh_error = error.code || 'REPORT_REFRESH_FAILED'; save(); }
    }
  }
  return { ...record, directory: dir, invocation_file: path.join(dir, 'invocation.json'), report_file: path.join(dir, 'index.html') };
}
module.exports = { executeTool, catalog, renderIndex, withToolBatch, flushToolReports };
