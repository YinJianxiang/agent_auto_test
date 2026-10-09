'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { RUNS_ROOT, ROOT, readDocument, redact } = require('./common');
const {
  createRun,
  loadRun,
  startAttempt,
  updateCheckpoint,
  finishAttempt,
  interruptRun,
  completeRun,
  listResumableRuns,
} = require('./run-state');

function args(argv) {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token.startsWith('--')) {
      const key = token.slice(2);
      const next = argv[i + 1];
      if (next && !next.startsWith('--')) { out[key] = next; i += 1; }
      else out[key] = true;
    } else out._.push(token);
  }
  return out;
}

function jsonOption(value, fallback) {
  if (value === undefined) return fallback;
  return JSON.parse(value);
}

function usage() {
  console.log(`Usage:\n  npm run runs -- create --task <task.yaml> [--kind initial|exploratory|regression] [--parent-run-id RUN]\n  npm run runs -- start-attempt --run <run.yaml> --case-id <id> [--capabilities '[...]']\n  npm run runs -- checkpoint --run <run.yaml> --case-id <id> --checkpoint <name>\n  npm run runs -- finish-attempt --run <run.yaml> --case-id <id> --outcome PASS\n  npm run runs -- interrupt --run <run.yaml> --reason <text>\n  npm run runs -- complete --run <run.yaml>\n  npm run runs -- validate <run.yaml>\n  npm run runs -- list --status resumable`);
}

function main() {
  const cli = args(process.argv.slice(2));
  const command = cli._[0];
  if (!command) return usage();
  if (command === 'report') {
    require('./integrations/tapd').loadEnvFile();
    console.log(JSON.stringify({ report_file:require('./run-report').writeRunReport(path.resolve(cli.run)) },null,2));
    return;
  }
  if (command === 'create') {
    const result = createRun({
      taskFile: path.resolve(cli.task),
      kind: cli.kind || 'initial',
      parentRunId: cli['parent-run-id'] || null,
    });
    console.log(JSON.stringify({ created: true, file: result.file, run_id: result.run.run_id, test_task_revision: result.run.test_task_revision }, null, 2));
    return;
  }
  if (command === 'start-attempt') {
    const result = startAttempt(path.resolve(cli.run), {
      caseId: cli['case-id'],
      capabilities: jsonOption(cli.capabilities, []),
      actorIds: jsonOption(cli['actor-ids'], []),
      evidenceMode: cli['evidence-mode'] || 'live',
      reconciled: cli.reconciled === true || cli.reconciled === 'true',
    });
    console.log(JSON.stringify({ attempt: result.attempt, run_status: result.run.status }, null, 2));
    return;
  }
  if (command === 'checkpoint') {
    const run = updateCheckpoint(path.resolve(cli.run), {
      caseId: cli['case-id'],
      attemptId: cli['attempt-id'],
      checkpoint: cli.checkpoint,
      stepIndex: cli['step-index'] ? Number(cli['step-index']) : undefined,
    });
    console.log(JSON.stringify(redact(run), null, 2));
    return;
  }
  if (command === 'finish-attempt') {
    const run = finishAttempt(path.resolve(cli.run), {
      caseId: cli['case-id'],
      attemptId: cli['attempt-id'],
      outcome: cli.outcome,
      actual: cli.actual,
      evidence: jsonOption(cli.evidence, []),
      defectRefs: jsonOption(cli['defect-refs'], []),
    });
    console.log(JSON.stringify(redact(run), null, 2));
    return;
  }
  if (command === 'interrupt') {
    console.log(JSON.stringify(redact(interruptRun(path.resolve(cli.run), cli.reason)), null, 2));
    return;
  }
  if (command === 'complete') {
    console.log(JSON.stringify(redact(completeRun(path.resolve(cli.run))), null, 2));
    return;
  }
  if (command === 'validate') {
    const run = loadRun(path.resolve(cli._[1]));
    console.log(JSON.stringify({ valid: true, run_id: run.run_id, status: run.status }, null, 2));
    return;
  }
  if (command === 'list') {
    console.log(JSON.stringify(listResumableRuns().map(({ file, run }) => ({ file, ...redact(run) })), null, 2));
    return;
  }
  usage();
}

try { main(); } catch (error) { console.error(error.message); process.exitCode = 1; }
