'use strict';

// Append-only observations; the current view is rebuilt, never used as evidence.
const fs = require('node:fs');
const path = require('node:path');
const { ROOT, readDocument, writeDocument, atomicWrite, sha256Text, sha256File } = require('./common');
const BASE = path.join(ROOT, '.test-workbench', 'current-reports');
function key(value) { return sha256Text(String(value)).slice(0, 24); }
function expectedRevision(item) { return sha256Text(JSON.stringify(item.expected ?? null)); }
function clean(value) {
  let text = String(value ?? '');
  for (const [name, secret] of Object.entries(process.env)) if (/PASSWORD|PASSWD|SECRET|TOKEN|COOKIE|AUTHORIZATION|LOGIN_CODE/i.test(name) && secret) text = text.split(secret).join('[REDACTED]');
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\|/g, '&#124;').replace(/[\[\]`]/g, ch => `\\${ch}`).replace(/[\r\n]/g, ' ');
}
function directory(group, base = BASE) { return require('./output-store').resolve(path.join(base, key(group))); }
function withLock(group, base, action) {
  const dir = directory(group, base);
  fs.mkdirSync(dir, { recursive:true });
  const lockFile = path.join(dir, '.lock');
  let lock;
  try { lock = fs.openSync(lockFile, 'wx'); }
  catch (error) { if (error.code === 'EEXIST') throw new Error('CURRENT_REPORT_BUSY: retry report export after the other writer completes'); throw error; }
  try { return action(); }
  finally { fs.closeSync(lock); fs.unlinkSync(lockFile); }
}
function rebuildUnlocked(group, base) {
  const dir = directory(group, base);
  const config = readDocument(path.join(dir, 'config.json'));
  const events = fs.readdirSync(path.join(dir, 'events')).filter(f => f.endsWith('.json')).sort().map(f => readDocument(path.join(dir, 'events', f)));
  const cases = config.cases.map(item => {
    const observations = events.flatMap(event => event.cases.filter(c => c.case_id === item.case_id).map(c => ({ ...c, source: event.source, observed_at: c.observed_at || event.observed_at, event_id: event.event_id })));
    observations.sort((a,b) => a.observed_at.localeCompare(b.observed_at) || a.event_id.localeCompare(b.event_id));
    const latest = observations.at(-1);
    return { ...item, status: !latest ? 'NOT_RUN' : latest.expected_revision !== expectedRevision(item) ? 'NEEDS_RETEST' : latest.status, latest: latest || null };
  });
  const counts = {};
  for (const item of cases) counts[item.status] = (counts[item.status] || 0) + 1;
  const report = { group, updated_at: new Date().toISOString(), total: cases.length, counts, cases, history: events.map(({ cases: ignored, ...event }) => event), notes: config.notes || [] };
  writeDocument(path.join(dir, 'current.json'), report);
  const lines = [`# ${clean(config.title || group)}：当前总报告`, '', `更新时间：${report.updated_at}`, '', `总计 ${cases.length}；${Object.entries(counts).map(([k,v]) => `${k} ${v}`).join('；')}`, '', '这是跨轮次的最新状态汇总。历史证据复核不等于重新执行；预期改变而未重新核验的用例标为 NEEDS_RETEST。', '', ...report.notes.map(n => `- ${clean(n)}`), '', '| 用例 | 标题 | 当前状态 | 证据方式 / 时间 | 来源 | 实际结果 |', '|---|---|---|---|---|---|'];
  for (const c of cases) lines.push(`| ${clean(c.case_id)} | ${clean(c.title)} | ${c.status} | ${clean(c.latest?.kind)} / ${clean(c.latest?.observed_at)} | ${clean(c.latest?.source)} | ${clean(c.latest?.actual)} |`);
  lines.push('', '历史事件（原始 Run 报告保持独立）：', '', ...report.history.map(e => `- ${clean(e.observed_at)} / ${clean(e.source)} / ${e.event_id}`), '');
  atomicWrite(path.join(dir, 'current.md'), lines.join('\n'));
  return { report_file: path.join(dir, 'current.md'), state_file: path.join(dir, 'current.json'), counts };
}
function rebuild(group, base = BASE) { return withLock(group, base, () => rebuildUnlocked(group, base)); }
function configure(input, base = BASE) { return withLock(input.group, base, () => configureUnlocked(input, base)); }
function configureUnlocked({ group, title, cases, notes = [], task_ids = [] }, base) {
  if (!group || !Array.isArray(cases) || new Set(cases.map(c => c.case_id)).size !== cases.length || cases.some(c => !c.case_id)) throw new Error('INVALID_CURRENT_REPORT_INVENTORY');
  const dir = directory(group, base);
  fs.mkdirSync(path.join(dir, 'events'), { recursive: true });
  writeDocument(path.join(dir, 'config.json'), { group, title, cases: cases.map(c => ({ case_id:c.case_id, title:c.title, expected:c.expected })), notes });
  for (const id of task_ids) writeDocument(path.join(base, 'bindings', `${key(id)}.json`), { task_id:id, group });
  return rebuildUnlocked(group, base);
}
function append(group, event, base = BASE) { return withLock(group, base, () => appendUnlocked(group, event, base)); }
function appendUnlocked(group, event, base) {
  if (!event.source || !event.observed_at || !Number.isFinite(Date.parse(event.observed_at)) || !Array.isArray(event.cases)) throw new Error('INVALID_CURRENT_REPORT_EVENT');
  const allowed = new Set(['PASS','FAIL','ERROR','BLOCKED','NO_DATA','SKIPPED','NOT_VERIFIED','NEEDS_RETEST','OBSERVATION','PASS_REEVALUATED','REVIEW_REQUIRED']);
  const inventory = new Set(readDocument(path.join(directory(group, base), 'config.json')).cases.map(c => c.case_id));
  if (new Set(event.cases.map(c => c.case_id)).size !== event.cases.length || event.cases.some(c => !inventory.has(c.case_id))) throw new Error('CURRENT_REPORT_CASE_OUTSIDE_INVENTORY');
  for (const c of event.cases) if (!allowed.has(c.status) || !c.case_id || !c.expected_revision || !c.kind) throw new Error('INVALID_CURRENT_REPORT_RESULT');
  if (!event.evidence?.length) throw new Error('CURRENT_REPORT_EVIDENCE_REQUIRED');
  for (const ref of event.evidence) if (sha256File(path.resolve(ROOT, ref.file)) !== ref.sha256) throw new Error('CURRENT_REPORT_EVIDENCE_CHANGED');
  const event_id = sha256Text(JSON.stringify(event));
  writeDocument(path.join(directory(group, base), 'events', `${event_id}.json`), { ...event, event_id });
  return rebuildUnlocked(group, base);
}
function syncRun(runFile, run, task, source, base = BASE) {
  const store = require('./output-store');
  runFile = store.resolve(runFile);
  const binding = store.resolve(path.join(base, 'bindings', `${key(run.test_task_id)}.json`));
  const group = fs.existsSync(binding) ? readDocument(binding).group : `task:${run.test_task_id}`;
  const configFile = path.join(directory(group, base), 'config.json');
  if (!fs.existsSync(configFile)) configure({ group, title:task.title, cases:source.cases }, base);
  else if (!fs.existsSync(binding)) {
    const config = readDocument(configFile);
    const inventory = new Map(config.cases.map(c => [c.case_id,c]));
    // Exporting an old Run must never restore an obsolete expected value.
    // Existing expectations change only through explicit inventory review.
    for (const c of source.cases) if (!inventory.has(c.case_id)) inventory.set(c.case_id, c);
    configure({ ...config, cases:[...inventory.values()] }, base);
  }
  const cases = source.cases.flatMap(c => {
    const attempts = run.results[c.case_id]?.attempts || [];
    const latest = attempts.filter(a => a.completed_at).at(-1);
    if (!latest) return [];
    return [{ case_id:c.case_id, expected_revision:expectedRevision(c), status:latest.outcome, actual:typeof latest.actual === 'string' ? latest.actual : latest.actual?.message || JSON.stringify(latest.actual), kind:latest.evidence_mode || 'run', observed_at:latest.completed_at }];
  });
  return append(group, { source:run.run_id, observed_at:run.updated_at, evidence:[{file:path.relative(ROOT,runFile),sha256:sha256File(runFile)}], cases }, base);
}
module.exports = { configure, append, rebuild, syncRun, expectedRevision, directory };

if (require.main === module) {
  try {
    const [command, file] = process.argv.slice(2);
    const input = readDocument(path.resolve(file));
    const result = command === 'configure' ? configure(input) : command === 'review' ? append(input.group, input.event) : command === 'rebuild' ? rebuild(input.group) : (() => { throw new Error('Usage: current-report.js configure|review|rebuild <json>'); })();
    console.log(JSON.stringify(result, null, 2));
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
