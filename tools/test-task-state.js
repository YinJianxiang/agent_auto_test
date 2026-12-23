'use strict';

const fs = require('node:fs');
const path = require('node:path');
const {
  ROOT,
  TASKS_ROOT,
  readDocument,
  writeDocument,
  hashDefinition,
  resolveProjectPath,
  ensureDir,
  nowIso,
} = require('./common');
const { loadCaseSource, selectCases } = require('./case-source');
const { actionCapabilities, actionValidationIssues } = require('./action-contract');
const { fixtureDefinitionIssues } = require('./data-fixtures');

const TASK_STATUSES = new Set(['planned', 'active', 'completed', 'cancelled']);
const SELECTION_MODES = new Set(['all', 'ids']);
const DISPOSITIONS = new Set(['selected', 'excluded', 'retired', 'phase_deferred']);
const CAPABILITIES = new Set([
  'ui-write',
  'api-write',
  'db-read',
  'direct-db-write',
  'test-data-create',
  'frontend-mock',
  'fault-injection',
  'multi-account',
  'file-read',
  'permission-check',
]);

function taskDefinition(task) {
  const {
    case_source,
    selection,
    case_dispositions,
    environment_ref,
    actors,
    execution_policy,
    data_refs,
    data_fixtures,
  } = task;
  return { case_source, selection, case_dispositions, environment_ref, actors, execution_policy, data_refs,
    ...(data_fixtures !== undefined ? { data_fixtures } : {}) };
}

function validateTestTask(value, options = {}) {
  const errors = [];
  const task = value || {};
  if (task.schema_version !== 1) errors.push('schema_version must be 1');
  if (!task.test_task_id || !/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(task.test_task_id)) errors.push('test_task_id is required');
  if (!TASK_STATUSES.has(task.status)) errors.push(`status must be one of ${[...TASK_STATUSES].join(', ')}`);
  if (!task.case_source || !['file', 'platform'].includes(task.case_source.kind)) errors.push('case_source.kind must be file or platform');
  if (!task.case_source?.ref) errors.push('case_source.ref is required');
  if (!/^sha256:[a-f0-9]{64}$/.test(task.case_source?.revision || '') && task.case_source?.kind === 'file') {
    errors.push('file case_source.revision must be sha256:<64 lowercase hex>');
  }
  if (!task.case_source?.revision && task.case_source?.kind === 'platform') errors.push('platform case_source.revision is required');
  if (!SELECTION_MODES.has(task.selection?.mode)) errors.push('selection.mode must be all or ids');
  if (task.selection?.mode === 'ids' && (!Array.isArray(task.selection.case_ids) || task.selection.case_ids.length === 0)) errors.push('ids selection requires non-empty case_ids');
  if (!task.actors || typeof task.actors !== 'object' || Array.isArray(task.actors) || Object.keys(task.actors).length === 0) errors.push('actors must be a non-empty mapping');
  if (!task.execution_policy || typeof task.execution_policy !== 'object') errors.push('execution_policy is required');
  const allowed = task.execution_policy?.allowed || [];
  if (!Array.isArray(allowed) || allowed.some((cap) => !CAPABILITIES.has(cap))) errors.push('execution_policy.allowed contains unsupported capability');
  if (!Array.isArray(task.data_refs || [])) errors.push('data_refs must be an array');
  if (task.data_fixtures !== undefined) {
    errors.push(...fixtureDefinitionIssues(task.data_fixtures));
    if (task.data_fixtures?.length) for (const cap of ['test-data-create', 'direct-db-write', 'db-read']) {
      if (!Array.isArray(allowed) || !allowed.includes(cap) || task.execution_policy?.forbidden?.includes(cap)) errors.push(`FIXTURE_CAPABILITY_NOT_AUTHORIZED: ${cap}`);
    }
  }
  for (const [caseId, disposition] of Object.entries(task.case_dispositions || {})) {
    if (!DISPOSITIONS.has(disposition?.disposition)) errors.push(`invalid disposition for ${caseId}`);
  }
  if (options.resolveSource && task.case_source.kind === 'file') {
    try {
      const source = pinnedSource(task, options.projectRoot || ROOT);
      if (source.revision !== task.case_source.revision) errors.push('CASE_SOURCE_CHANGED');
      const selected = selectCases(source, task.selection);
      const missingIds = task.selection.mode === 'ids'
        ? (task.selection.case_ids || []).filter((id) => !selected.some((item) => item.case_id === id))
        : [];
      if (missingIds.length) errors.push(`CASE_IDS_NOT_FOUND: ${missingIds.join(', ')}`);
      for (const testCase of selected) {
        const actionIssues = actionValidationIssues(testCase.actions || []);
        if (actionIssues.length) errors.push(`CASE_ACTION_INVALID: ${testCase.case_id}: ${actionIssues.join(', ')}`);
        const required = actionCapabilities(testCase.actions || []);
        const unauthorized = required.filter((capability) => !allowed.includes(capability));
        if (unauthorized.length) errors.push(`CASE_CAPABILITY_NOT_AUTHORIZED: ${testCase.case_id}: ${unauthorized.join(', ')}`);
      }
    } catch (error) {
      errors.push(error.message);
    }
  }
  return { valid: errors.length === 0, errors };
}

function loadTestTask(file) {
  const task = readDocument(file);
  const result = validateTestTask(task, { resolveSource: true, projectRoot: ROOT });
  if (!result.valid) {
    const error = new Error(`INVALID_TEST_TASK: ${result.errors.join('; ')}`);
    error.validation = result;
    throw error;
  }
  return task;
}

function resolveCaseSource(task, projectRoot = ROOT) {
  if (task.case_source.kind !== 'file') throw new Error('PLATFORM_SOURCE_REQUIRES_ADAPTER');
  const source = pinnedSource(task, projectRoot);
  if (source.revision !== task.case_source.revision) throw new Error('CASE_SOURCE_CHANGED');
  return source;
}
function pinnedSource(task, projectRoot) {
  let source,error;
  try {source=loadCaseSource(task.case_source.ref,projectRoot);}catch(e){error=e;}
  if(source?.revision===task.case_source.revision)return source;
  const archived=require('./output-store').archivedSource(task.case_source.revision);
  if(archived) {const historical=loadCaseSource(archived,projectRoot);if(historical.revision===task.case_source.revision)return {...historical,archived_source:true};}
  if(error)throw error;return source;
}

function createTestTask(input, runtimeRoot = TASKS_ROOT) {
  const task = { ...input };
  const validation = validateTestTask(task, { resolveSource: true, projectRoot: ROOT });
  if (!validation.valid) throw new Error(`INVALID_TEST_TASK: ${validation.errors.join('; ')}`);
  const definitionRevision = hashDefinition(taskDefinition(task));
  const now = nowIso();
  const stored = {
    ...task,
    definition_revision: definitionRevision,
    created_at: task.created_at || now,
    updated_at: now,
  };
  if (runtimeRoot === TASKS_ROOT && fs.existsSync(require('./output-store').taskFile(stored.test_task_id))) throw new Error(`TEST_TASK_EXISTS: ${stored.test_task_id}`);
  const file = runtimeRoot === TASKS_ROOT
    ? path.join(require('./output-store').taskDirectory(stored), 'task.yaml')
    : path.join(runtimeRoot, stored.test_task_id, 'task.yaml');
  if (fs.existsSync(file)) throw new Error(`TEST_TASK_EXISTS: ${stored.test_task_id}`);
  ensureDir(path.dirname(file));
  writeDocument(file, stored);
  if (runtimeRoot === TASKS_ROOT && !require('./output-store').internalSource(stored.case_source.ref)) require('./output-store').register('tasks',stored.test_task_id,file);
  return { task: stored, file };
}

function listTestTasks(runtimeRoot = TASKS_ROOT) {
  const legacy = !fs.existsSync(runtimeRoot) ? [] : fs.readdirSync(runtimeRoot, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => path.join(runtimeRoot, entry.name, 'task.yaml'))
    .filter(fs.existsSync);
  const store = require('./output-store');
  const registered = runtimeRoot === TASKS_ROOT ? Object.keys(store.registry().tasks).map(id=>store.taskFile(id)) : [];
  return [...new Set([...legacy.map(file=>store.resolve(file)), ...registered])]
    .filter(fs.existsSync)
    .map((file) => {
      const task = readDocument(file);
      return {
        test_task_id: task.test_task_id,
        title: task.title,
        status: task.status,
        definition_revision: task.definition_revision,
        file,
      };
    });
}

module.exports = {
  CAPABILITIES,
  TASK_STATUSES,
  taskDefinition,
  validateTestTask,
  loadTestTask,
  resolveCaseSource,
  createTestTask,
  listTestTasks,
};

