'use strict';
// Usage: node scripts/benchmark-tool-rounds.js --before <trusted old tools directory> [--rounds 5]
const fs = require('node:fs');
const path = require('node:path');
const { parseArgs } = require('node:util');
const { execFileSync } = require('node:child_process');
const assert = require('node:assert/strict');

function stats(values) {
  assert(values.length && values.every(Number.isFinite));
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  const median = sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
  return { min: sorted[0], median: Number(median.toFixed(2)), max: sorted.at(-1) };
}

function summarize(rows) {
  const fields = ['elapsed_ms', 'spawn_to_close_ms', 'overhead_ms', 'processes', 'invocation_reads',
    'tool_indexes', 'requirement_reports', 'home_indexes'];
  const side = key => Object.fromEntries(fields.map(field => [field, stats(rows.map(r => r[key][field]))]));
  const before = side('before'), after = side('after');
  return {
    history: rows[0].history, rounds: rows.length, before, after,
    paired_overhead_reduction_pct: stats(rows.map(r => r.overhead_reduction_pct)),
    reduction_of_medians_pct: Number((100 * (1 - after.overhead_ms.median / before.overhead_ms.median)).toFixed(2)),
    rounds_at_least_70_pct: rows.filter(r => r.overhead_reduction_pct >= 70).length,
  };
}

function main() {
  const { values } = parseArgs({ options: { before: { type: 'string' }, rounds: { type: 'string', default: '5' } } });
  const rounds = Number(values.rounds);
  assert(Number.isSafeInteger(rounds) && rounds >= 5, 'Provide --rounds >= 5');
  assert(values.before, 'Provide --before <trusted old tools directory>');
  const before = fs.realpathSync(values.before);
  assert(fs.statSync(path.join(before, 'tool-execution.js')).isFile());
  const base = path.resolve(__dirname, '../.test-workbench');
  fs.mkdirSync(base, { recursive: true });
  const dir = fs.mkdtempSync(path.join(base, 'tool-benchmark-'));
  console.log(dir);
  const write = (file, data) => fs.writeFileSync(path.join(dir, file), JSON.stringify(data, null, 2) + '\n', { flag: 'wx' });
  const histories = [0, 100], rows = [];
  const meta = { before, node: process.version, platform: process.platform, rounds, histories, started_at: new Date().toISOString() };
  write('config.json', meta);
  // Each measurement starts a fresh process, running the existing before/after pair sequentially.
  for (let round = 1; round <= rounds; round++) {
    for (const history of round % 2 ? histories : [...histories].reverse()) {
      const started_at = new Date().toISOString();
      const raw = execFileSync(process.execPath, [path.join(__dirname, 'benchmark-tool-execution.js'),
        '--before', before, '--history', String(history)], { encoding: 'utf8', windowsHide: true });
      const row = { round, started_at, ...JSON.parse(raw) };
      assert.equal(row.history, history);
      assert.equal(row.baseline, 'external');
      assert.equal(row.calls, 22);
      assert.equal(row.before.processes, row.calls);
      assert.equal(row.after.processes, row.calls);
      write(`history-${history}-round-${round}.json`, row);
      rows.push(row);
      console.log({ history, round, before_ms: row.before.overhead_ms, after_ms: row.after.overhead_ms, pct: row.overhead_reduction_pct });
    }
  }
  const summary = histories.map(history => summarize(rows.filter(row => row.history === history)));
  write('results.json', { ...meta, finished_at: new Date().toISOString(), summary, rows });
  console.log(JSON.stringify(summary, null, 2));
}

if (require.main === module) main();
module.exports = { stats, summarize };
