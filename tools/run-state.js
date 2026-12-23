'use strict';

const fs = require('node:fs');
const path = require('node:path');
const {
  RUNS_ROOT,
  readDocument,
  writeDocument,
  readText,
  id,
  nowIso,
  redact,
  ensureDir,
  hashDefinition,
} = require('./common');
const { loadTestTask, resolveCaseSource, CAPABILITIES } = require('./test-task-state');
const { executableIssues, selectCases } = require('./case-source');

const RUN_KINDS = new Set(['initial', 'exploratory', 'regression']);
const RUN_STATUSES = new Set(['planned', 'running', 'interrupted', 'completed', 'cancelled', 'error']);
const OUTCOMES = new Set(['PASS', 'FAIL', 'NO_DATA', 'BLOCKED', 'SKIPPED', 'ERROR']);
const EVIDENCE_MODES = new Set(['live', 'frontend-mock', 'api-direct', 'hybrid']);
const CHECKPOINTS = new Set(['before_action', 'action_dispatched', 'effect_confirmed']);

function loadRun(file) {
  const run = readDocument(file);
  validateRun(run);
  return run;
}

function validateRun(run) {
  const errors = [];
  if (!run || run.schema_version !== 1) errors.push('schema_version must be 1');
  if (!run.run_id) errors.push('run_id is required');
  if (!run.test_task_id) errors.push('test_task_id is required');
  if (!/^sha256:[a-f0-9]{64}$/.test(run.test_task_revision || '')) errors.push('test_task_revision is invalid');
  if (!RUN_KINDS.has(run.run_kind)) errors.push(`run_kind must be one of ${[...RUN_KINDS].join(', ')}`);
  if (!RUN_STATUSES.has(run.status)) errors.push(`status must be one of ${[...RUN_STATUSES].join(', ')}`);
  if (run.run_kind === 'regression' && !run.parent_run_id) errors.push('regression run requires parent_run_id');
  for (const [caseId, result] of Object.entries(run.results || {})) {
    if (!Array.isArray(result.attempts)) errors.push(`results.${caseId}.attempts must be an array`);
    for (const attempt of result.attempts || []) {
      if (!OUTCOMES.has(attempt.outcome)) errors.push(`invalid outcome for ${caseId}`);
      if (!EVIDENCE_MODES.has(attempt.evidence_mode)) errors.push(`invalid evidence_mode for ${caseId}`);
      if (attempt.checkpoint && !CHECKPOINTS.has(attempt.checkpoint)) errors.push(`invalid checkpoint for ${caseId}`);
    }
  }
  if (errors.length) {
    const error = new Error(`INVALID_RUN: ${errors.join('; ')}`);
    error.validation = { valid: false, errors };
    throw error;
  }
  return { valid: true, errors: [] };
}

function runFileFromId(runId, runtimeRoot = RUNS_ROOT) {
  if (runtimeRoot === RUNS_ROOT) return require('./output-store').runFile(runId);
  return path.join(runtimeRoot, runId, 'run.yaml');
}

function createRun(options) {
  const task = loadTestTask(options.taskFile);
  const kind = options.kind || 'initial';
  if (!RUN_KINDS.has(kind)) throw new Error(`INVALID_RUN_KIND: ${kind}`);
  if (kind === 'regression' && !options.parentRunId) throw new Error('PARENT_RUN_REQUIRED');
  if (kind !== 'regression' && options.parentRunId) throw new Error('PARENT_RUN_ONLY_FOR_REGRESSION');
  const runId = options.runId || id('RUN');
  const now = nowIso();
  const run = {
    schema_version: 1,
    run_id: runId,
    test_task_id: task.test_task_id,
    test_task_revision: task.definition_revision,
    case_source_revision: task.case_source.revision,
    run_kind: kind,
    parent_run_id: options.parentRunId || null,
    status: 'planned',
    environment_ref: task.environment_ref,
    actors: Object.fromEntries(Object.entries(task.actors).map(([name, actor]) => [name, {
      account_profile: actor.account_profile,
      session_alias: actor.session_alias || null,
      identity_status: 'unverified',
    }])),
    execution_policy: {
      allowed: [...(task.execution_policy.allowed || [])],
      forbidden: [...(task.execution_policy.forbidden || [])],
    },
    browser_sessions: {},
    cursor: null,
    blockers: [],
    results: {},
    created_at: now,
    updated_at: now,
    state_version: 1,
  };
  validateRun(run);
  if (fs.existsSync(runFileFromId(runId))) throw new Error(`RUN_EXISTS: ${runId}`);
  const file = path.join(require('./output-store').reserveRunDirectory(task,runId), 'run.yaml');
  if (fs.existsSync(file)) throw new Error(`RUN_EXISTS: ${runId}`);
  ensureDir(path.dirname(file));
  writeDocument(file, run);
  if (!require('./output-store').internalSource(task.case_source.ref)) require('./output-store').register('runs',runId,file);
  return { run, file };
}

function saveRun(file, run) {
  run.summary = summarizeRun(run);
  run.updated_at = nowIso();
  run.state_version = (run.state_version || 0) + 1;
  validateRun(run);
  writeDocument(file, redact(run));
  return run;
}

function ensureCase(run, task, caseId) {
  const source = resolveCaseSource(task);
  const selected = selectCases(source, task.selection);
  const testCase = selected.find((item) => item.case_id === caseId);
  if (!testCase) throw new Error(`CASE_NOT_SELECTED: ${caseId}`);
  const disposition = task.case_dispositions?.[caseId]?.disposition;
  if (disposition && disposition !== 'selected') throw new Error(`CASE_NOT_EXECUTABLE_DISPOSITION: ${caseId}:${disposition}`);
  return testCase;
}

function requireCapabilities(run, capabilities = []) {
  if (!Array.isArray(capabilities)) throw new Error('CAPABILITIES_MUST_BE_ARRAY');
  for (const capability of capabilities) {
    if (!CAPABILITIES.has(capability)) throw new Error(`UNSUPPORTED_CAPABILITY: ${capability}`);
    if (!(run.execution_policy.allowed || []).includes(capability)) {
      throw new Error(`CAPABILITY_NOT_AUTHORIZED: ${capability}`);
    }
  }
}

function startAttempt(runFile, input) {
  const run = loadRun(runFile);
  if (!['planned', 'running', 'interrupted'].includes(run.status)) throw new Error(`RUN_NOT_EXECUTABLE: ${run.status}`);
  if (run.cursor?.reconcile_required && !input.reconciled) throw new Error('RUN_RECONCILIATION_REQUIRED');
  const taskFile = require('./output-store').taskFile(run.test_task_id);
  const task = loadTestTask(taskFile);
  const testCase = ensureCase(run, task, input.caseId);
  const issues = executableIssues(testCase);
  if (issues.length) throw new Error(`CASE_NOT_EXECUTABLE: ${input.caseId}: ${issues.join(', ')}`);
  for (const capability of input.capabilities || []) {
    if ((run.execution_policy.forbidden || []).includes(capability)) throw new Error(`CAPABILITY_NOT_AUTHORIZED: ${capability}`);
  }
  requireCapabilities(run, input.capabilities || []);
  if ((input.actorIds || []).length > 1 && !(run.execution_policy.allowed || []).includes('multi-account')) throw new Error('CAPABILITY_NOT_AUTHORIZED: multi-account');
  const attemptId = input.attemptId || id('ATTEMPT');
  const attempt = {
    attempt_id: attemptId,
    outcome: 'NO_DATA',
    evidence_mode: input.evidenceMode || 'live',
    checkpoint: 'before_action',
    actual: null,
    evidence: [],
    defect_refs: [],
    actor_ids: input.actorIds || [],
    required_capabilities: input.capabilities || [],
    started_at: nowIso(),
    completed_at: null,
  };
  if (!run.results[input.caseId]) run.results[input.caseId] = { attempts: [] };
  run.results[input.caseId].attempts.push(attempt);
  refreshCursor(run);
  run.status = 'running';
  saveRun(runFile, run);
  return { run, attempt };
}

// All mutations remain synchronous on one event loop. Keep the traditional
// cursor for readers, but never hide a sibling's unconfirmed dispatch.
function refreshCursor(run) {
  const active = [];
  for (const [case_id, result] of Object.entries(run.results)) {
    for (const a of result.attempts) if (!a.completed_at) active.push({ case_id,
      attempt_id: a.attempt_id, step_index: a.step_index ?? 0, checkpoint: a.checkpoint,
      reconcile_required: a.checkpoint === 'action_dispatched' });
  }
  run.cursor = active.find(c => c.reconcile_required) || active.at(-1) || null;
  if (active.length > 1) run.active_cursors = active;
  else delete run.active_cursors;
}

function currentAttempt(run, caseId, attemptId) {
  const item = run.results?.[caseId];
  if (!item) throw new Error(`CASE_RESULT_NOT_FOUND: ${caseId}`);
  const attempt = attemptId ? item.attempts.find((entry) => entry.attempt_id === attemptId) : item.attempts.at(-1);
  if (!attempt) throw new Error(`ATTEMPT_NOT_FOUND: ${attemptId || ''}`);
  return attempt;
}

function updateCheckpoint(runFile, input) {
  const run = loadRun(runFile);
  if (!CHECKPOINTS.has(input.checkpoint)) throw new Error(`INVALID_CHECKPOINT: ${input.checkpoint}`);
  const attempt = currentAttempt(run, input.caseId, input.attemptId);
  attempt.checkpoint = input.checkpoint;
  if (Number.isInteger(input.stepIndex)) attempt.step_index = input.stepIndex;
  refreshCursor(run);
  return saveRun(runFile, run);
}

function finishAttempt(runFile, input) {
  const run = loadRun(runFile);
  if (!OUTCOMES.has(input.outcome)) throw new Error(`INVALID_OUTCOME: ${input.outcome}`);
  const attempt = currentAttempt(run, input.caseId, input.attemptId);
  attempt.outcome = input.outcome;
  attempt.actual = input.actual || null;
  attempt.evidence = Array.isArray(input.evidence) ? input.evidence : attempt.evidence;
  attempt.defect_refs = Array.isArray(input.defectRefs) ? input.defectRefs : attempt.defect_refs;
  attempt.checkpoint = input.checkpoint || 'effect_confirmed';
  attempt.completed_at = nowIso();
  refreshCursor(run);
  return saveRun(runFile, run);
}

function interruptRun(runFile, reason) {
  const run = loadRun(runFile);
  if (!['planned', 'running'].includes(run.status)) throw new Error(`RUN_NOT_INTERRUPTIBLE: ${run.status}`);
  run.status = 'interrupted';
  run.blockers = [...(run.blockers || []), { reason: reason || 'user-interrupted', at: nowIso() }];
  if (run.cursor?.checkpoint === 'action_dispatched') run.cursor.reconcile_required = true;
  return saveRun(runFile, run);
}

function summarizeRun(run) {
  const task = loadTestTask(require('./output-store').taskFile(run.test_task_id));
  if (task.definition_revision !== run.test_task_revision ||
      hashDefinition(require('./test-task-state').taskDefinition(task)) !== run.test_task_revision) {
    throw new Error('RUN_TASK_REVISION_CHANGED');
  }
  const source = resolveCaseSource(task);
  const cases = selectCases(source, task.selection);
  const counts = Object.fromEntries([...OUTCOMES, 'NOT_RUN', 'IN_PROGRESS'].map((key) => [key, 0]));
  const caseOutcomes = {};
  for (const item of cases) {
    const attempts = run.results?.[item.case_id]?.attempts || [];
    const latest = attempts.at(-1);
    const outcome = !latest ? 'NOT_RUN' : !latest.completed_at ? 'IN_PROGRESS' : latest.outcome;
    counts[outcome] += 1;
    caseOutcomes[item.case_id] = outcome;
  }
  const cleanup = run.data_fixtures?.status || 'not-required';
  const resourceStates = cases.map(item => run.results?.[item.case_id]?.attempts?.at(-1)?.actual?.business_resources).filter(Boolean);
  const resourceCleanup = !resourceStates.length ? 'not-required' : resourceStates.some(item => item.status === 'cleanup-failed') ? 'cleanup-failed'
    : resourceStates.some(item => !['cleaned', 'preserved'].includes(item.status)) ? 'reconcile-required'
      : resourceStates.some(item => item.status === 'preserved') ? 'preserved' : 'cleaned';
  const allFinished = cases.length > 0 && counts.NOT_RUN === 0 && counts.IN_PROGRESS === 0;
  let outcome = 'INCOMPLETE';
  if (cleanup === 'error' || ['cleanup-failed', 'reconcile-required'].includes(resourceCleanup) || counts.ERROR) outcome = 'ERROR';
  else if (counts.FAIL) outcome = 'FAIL';
  else if (counts.BLOCKED || counts.NO_DATA) outcome = 'BLOCKED';
  else if (allFinished && run.status !== 'interrupted' && !run.cursor?.reconcile_required && ['cleaned', 'not-required'].includes(cleanup)) {
    outcome = counts.SKIPPED ? 'SKIPPED' : 'PASS';
  }
  const business = require('./business-verification').assessRun(source, cases, run, { sourceVerified: true });
  return { total: cases.length, counts, case_outcomes: caseOutcomes, all_finished: allFinished,
    cleanup_status: cleanup, resource_cleanup_status: resourceCleanup,
    resource_leftovers: resourceStates.flatMap(item => item.resources || []).filter(item => item.status !== 'cleaned'),
    outcome, business_verification: business };
}

function completeRun(runFile, options = {}) {
  const run = loadRun(runFile);
  if (!['planned', 'running', 'interrupted'].includes(run.status)) throw new Error(`RUN_NOT_COMPLETABLE: ${run.status}`);
  if (run.status === 'interrupted') throw new Error('RUN_RECONCILIATION_REQUIRED');
  if (run.cursor?.reconcile_required) throw new Error('RUN_RECONCILIATION_REQUIRED');
  if (run.data_fixtures && run.data_fixtures.status !== 'cleaned') throw new Error('RUN_FIXTURE_CLEANUP_REQUIRED');
  for (const result of Object.values(run.results || {})) {
    for (const attempt of result.attempts || []) {
      if (!attempt.completed_at) throw new Error('ATTEMPT_INCOMPLETE');
    }
  }
  const summary = summarizeRun(run);
  if (!summary.all_finished) {
    saveRun(runFile, run);
    if (options.allowPartial) return run;
    throw new Error('RUN_CASES_INCOMPLETE: see summary.case_outcomes');
  }
  run.status = 'completed';
  run.cursor = null;
  return saveRun(runFile, run);
}

function recordRunFixtures(runFile, state) {
  const run = loadRun(runFile);
  run.data_fixtures = state;
  if (state.status === 'error') run.status = 'error';
  return saveRun(runFile, run);
}

function recordFixtureRecovery(runFile, manifests) {
  const run = loadRun(runFile);
  const at = nowIso();
  for (const result of Object.values(run.results || {})) {
    for (const attempt of result.attempts || []) if (!attempt.completed_at) {
      attempt.outcome = 'ERROR';
      attempt.actual = { message: 'Execution interrupted; fixture data recovered. Business side effects require reconciliation.' };
      attempt.completed_at = at;
    }
  }
  run.status = 'interrupted';
  delete run.active_cursors;
  run.cursor = { ...(run.cursor || {}), reconcile_required: true };
  run.data_fixtures = { status: 'cleaned', manifests, recovered_at: at };
  run.blockers = [...(run.blockers || []).filter((b) => b.reason !== 'FIXTURE_RECOVERED_RECONCILIATION_REQUIRED'),
    { reason: 'FIXTURE_RECOVERED_RECONCILIATION_REQUIRED', at }];
  return saveRun(runFile, run);
}

function listResumableRuns(runtimeRoot = RUNS_ROOT) {
  const legacy = !fs.existsSync(runtimeRoot) ? [] : fs.readdirSync(runtimeRoot, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => path.join(runtimeRoot, entry.name, 'run.yaml'))
    .filter(fs.existsSync);
  const store = require('./output-store');
  const registered = runtimeRoot === RUNS_ROOT ? Object.keys(store.registry().runs).map(id=>store.runFile(id)) : [];
  return [...new Set([...legacy.map(file=>store.resolve(file)), ...registered])]
    .filter(fs.existsSync)
    .map((file) => ({ file, run: readDocument(file) }))
    .filter(({ run }) => ['planned', 'running', 'interrupted'].includes(run.status));
}

module.exports = {
  RUN_KINDS,
  RUN_STATUSES,
  OUTCOMES,
  EVIDENCE_MODES,
  CHECKPOINTS,
  validateRun,
  loadRun,
  createRun,
  startAttempt,
  updateCheckpoint,
  finishAttempt,
  interruptRun,
  completeRun,
  summarizeRun,
  recordRunFixtures,
  recordFixtureRecovery,
  listResumableRuns,
};
