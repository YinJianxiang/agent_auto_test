'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { AsyncLocalStorage } = require('node:async_hooks');
const { performance } = require('node:perf_hooks');
const scope = new AsyncLocalStorage();
const log = dir => path.join(dir, 'performance.jsonl');
const ms = n => Math.round(n * 1000) / 1000;

function withPerformance(dir, caseId, fn) {
  if (!dir) return fn();
  return scope.run({ dir, caseId }, fn);
}

// Never serialize parameters, URLs, return values or exception messages. In particular,
// a telemetry disk failure must not turn an accepted write into a retryable error.
function measure(stage, fn, step) {
  const context = scope.getStore();
  if (!context) return fn();
  const start = performance.now();
  function finish(ok) {
    const row = { stage, case_id: context.caseId, step, ms: ms(performance.now() - start), ok };
    try { fs.appendFileSync(log(context.dir), JSON.stringify(row) + '\n'); }
    catch { if (!context.warned) process.emitWarning('PERFORMANCE_LOG_UNAVAILABLE'); context.warned = true; }
  }
  try {
    const result = fn();
    if (typeof result?.then === 'function') return Promise.resolve(result).then(
      value => { finish(true); return value; }, error => { finish(false); throw error; });
    finish(true);
    return result;
  } catch (error) { finish(false); throw error; }
}

function analysis(dir) {
  const totals = new Map(), cases = [], slow = [];
  let invalid = 0, text = '';
  try { text = fs.readFileSync(log(dir), 'utf8'); }
  catch (error) { if (error.code !== 'ENOENT') invalid++; }
  for (const line of text.split('\n')) {
    if (!line) continue;
    let row;
    try { row = JSON.parse(line); } catch { invalid++; continue; }
    if (!/^[a-z][a-z.-]+$/.test(row?.stage || '') || !Number.isFinite(row.ms) || row.ms < 0) { invalid++; continue; }
    const item = totals.get(row.stage) || { stage: row.stage, count: 0, ms: 0, max: 0 };
    item.count++; item.ms = ms(item.ms + row.ms); item.max = Math.max(item.max, row.ms);
    totals.set(row.stage, item);
    if (row.stage === 'case.total') cases.push(row);
    else if (Number.isInteger(row.step)) slow.push(row);
  }
  const descending = (a,b) => b.ms - a.ms;
  return { totals: [...totals.values()].sort(descending), cases: cases.sort(descending),
    slow: slow.sort(descending).slice(0,10), invalid };
}

function markdown(dir, stats = analysis(dir)) {
  const { totals, cases, slow, invalid } = stats;
  const id = row => String(row.case_id || '—').replace(/[^\p{L}\p{N}._:-]/gu, '_');
  return ['','## 性能分析','', '单位 ms。阶段可嵌套或并行，累计值不可相加；仅统计截至渲染时已结束的采样。',
    ...(invalid ? [`有 ${invalid} 条记录不完整或不可读。`] : []), '',
    '| 阶段 | 次数 | 累计 | 最长 |','|---|---:|---:|---:|',
    ...totals.map(r => `| ${r.stage} | ${r.count} | ${r.ms} | ${r.max} |`), '',
    '### 用例总耗时（每次执行）','', ...cases.map(r => `- ${id(r)}：${r.ms}`), '',
    '### 最慢步骤 Top 10','', ...slow.map((r,i) => `- ${i+1}. ${id(r)} 第 ${r.step} 步 ${r.stage}：${r.ms}`), ''].join('\n');
}
module.exports = { withPerformance, measure, analysis, markdown };
