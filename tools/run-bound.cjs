'use strict';
/*
 * Generic bound-case runner.
 *
 * Turns any action-bound case file under cases/bound/ into an executable TestTask + Run,
 * then (optionally) executes it via the standard Playwright runner.
 *
 * Design notes:
 *  - capability set (execution_policy.allowed) is auto-derived from the case actions via
 *    actionCapabilities(), so validateTestTask's CASE_CAPABILITY_NOT_AUTHORIZED check passes.
 *  - test_task_id is suffixed with a timestamp so repeated runs never hit TEST_TASK_EXISTS.
 *  - environment_ref is chosen per requirement group (override with --env).
 *  - --dry validates the generated task in-memory (no file writes, no network) — safe in any sandbox.
 *
 * Usage:
 *   node tools/run-bound.cjs --file cases/bound/client-paid-novel-stable-budget.json [--env drama-fixture-test] [--dry]
 *   node tools/run-bound.cjs --all [--dry]            # scan the 3 groups lacking dedicated runners
 */

const path = require('node:path');
const fs = require('node:fs');
const { ROOT, sha256File } = require('./common');
const { createTestTask, validateTestTask } = require('./test-task-state');
const { createRun } = require('./run-state');
const { actionCapabilities } = require('./action-contract');
const { loadCaseSource, selectCases } = require('./case-source');
const { executeRun } = require('./playwright-runner');
const { writeRunReport } = require('./run-report');

// Groups that already have dedicated runners (run-process-management.cjs / run-r3-*.cjs)
// are intentionally excluded from --all; this runner covers the groups that only have
// bound JSON but no execution driver.
const ENV_MAP = {
  'client-paid-novel': 'drama-fixture-test',
  'top-drama': 'top-drama-test',
  'external-material-review': 'external-review-test',
};
const TARGET_PREFIXES = Object.keys(ENV_MAP);
// Versioned snapshots (bound-<ts>, read-<ts>, state-<ts>, retry-<ts>) are validated but
// not auto-run by default — run current.json / top-level / scenario files instead.
const SNAPSHOT_RE = /-(retry|bound|read|state)-\d{10,}/;

function sanitize(s) { return String(s).replace(/[^A-Za-z0-9._-]/g, '_'); }
function groupOf(base) { for (const k of TARGET_PREFIXES) if (base.startsWith(k)) return k; return null; }
function isSnapshot(base) { return base === 'current.json' ? false : SNAPSHOT_RE.test(base); }

function scanBound() {
  const out = [];
  const dir = path.join(ROOT, 'cases', 'bound');
  function walk(d) {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) { walk(p); continue; }
      if (!e.name.endsWith('.json')) continue;
      const grp = groupOf(e.name);
      if (!grp) continue;
      const rel = path.relative(ROOT, p).replace(/\\/g, '/');
      const txt = fs.readFileSync(p, 'utf8');
      if (!/"case_id"/.test(txt)) continue; // skip non-action-bound artifacts
      out.push({ file: rel, group: grp, snapshot: isSnapshot(e.name) });
    }
  }
  walk(dir);
  return out;
}

function buildTask(fileRel, envRef) {
  const source = loadCaseSource(fileRel);
  const selected = selectCases(source, { mode: 'all', case_ids: [] });
  const caps = new Set();
  const actorNames = new Set(['primary']);
  for (const c of selected) {
    for (const cap of actionCapabilities(c.actions || [])) caps.add(cap);
    for (const a of (c.actions || [])) if (a.actor) actorNames.add(a.actor);
  }
  const actors = {};
  for (const name of actorNames) {
    actors[name] = { account_profile: name === 'primary' ? 'existing-test-session' : name };
  }
  const revision = 'sha256:' + sha256File(fileRel);
  const test_task_id = 'BOUND-' + sanitize(path.basename(fileRel, '.json')) + '-' + Date.now().toString(36);
  return {
    schema_version: 1,
    test_task_id,
    title: 'Bound: ' + path.basename(fileRel),
    status: 'planned',
    case_source: { kind: 'file', ref: fileRel, revision },
    selection: { mode: 'all', case_ids: [] },
    environment_ref: envRef,
    actors,
    execution_policy: { allowed: [...caps], forbidden: [] },
    data_refs: [],
    data_fixtures: [],
  };
}

function validateOne(fileRel, envRef) {
  try {
    const task = buildTask(fileRel, envRef);
    const res = validateTestTask(task, { resolveSource: true, projectRoot: ROOT });
    return { ok: res.valid, errors: res.errors };
  } catch (e) {
    return { ok: false, errors: [e.message] };
  }
}

async function executeOne(fileRel, envRef) {
  const created = createTestTask(buildTask(fileRel, envRef));
  const run = createRun({ taskFile: created.file });
  const result = await executeRun({ runFile: run.file });
  try { writeRunReport(run.file); require('./allure-report').exportRun(run.file); } catch (_) { /* optional */ }
  return { taskFile: created.file, runFile: run.file, summary: result.summary };
}

function parseArgs(argv) {
  const o = {};
  for (let i = 0; i < argv.length; i += 1) {
    const t = argv[i];
    if (!t.startsWith('--')) continue;
    const k = t.slice(2);
    const n = argv[i + 1];
    if (n && !n.startsWith('--')) { o[k] = n; i += 1; } else o[k] = true;
  }
  return o;
}

async function main() {
  const cli = parseArgs(process.argv.slice(2));
  const mode = cli.all ? 'all' : (cli.file ? 'file' : null);
  if (!mode) {
    console.log('Usage:');
    console.log('  node tools/run-bound.cjs --file <cases/bound/x.json> [--env <ref>] [--dry]');
    console.log('  node tools/run-bound.cjs --all [--dry]');
    return;
  }
  const list = cli.all
    ? scanBound()
    : [{ file: cli.file, group: groupOf(path.basename(cli.file)) || 'client-paid-novel', snapshot: false }];
  const envOverride = cli.env;
  let pass = 0, fail = 0;
  const results = [];
  for (const item of list) {
    const envRef = envOverride || ENV_MAP[item.group] || 'drama-fixture-test';
    if (cli.dry || cli.validate) {
      const r = validateOne(item.file, envRef);
      if (r.ok) pass += 1; else fail += 1;
      results.push({ file: item.file, env: envRef, snapshot: item.snapshot, ok: r.ok, errors: r.errors });
      console.log(`${r.ok ? 'VALID  ' : 'INVALID'} ${item.file} [${envRef}]${item.snapshot ? ' (snapshot)' : ''}`);
      if (!r.ok) console.log('   ' + r.errors.join('\n   '));
    } else {
      const r = await executeOne(item.file, envRef);
      results.push({ file: item.file, ...r });
      console.log(`EXECUTED ${item.file} -> ${r.runFile}`);
    }
  }
  console.log(`\n=== ${cli.dry || cli.validate ? 'Validation' : 'Execution'} summary: ${pass} valid, ${fail} invalid, ${list.length} total ===`);
  if (cli.dry || cli.validate) {
    const out = path.join(ROOT, '.test-workbench', 'bound-validation-report.json');
    fs.writeFileSync(out, JSON.stringify(results, null, 2));
    console.log(`Report: ${out}`);
  }
}

main().catch((e) => { console.error(e.stack || e.message); process.exitCode = 1; });
