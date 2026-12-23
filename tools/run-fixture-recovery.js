'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { readDocument, hashDefinition } = require('./common');
const { loadTestTask, taskDefinition } = require('./test-task-state');
const { loadRun, recordFixtureRecovery, recordRunFixtures } = require('./run-state');
const { fixturePlan, recoverFixtures } = require('./data-fixtures');

async function recoverRunFixtures({ runFile, environment, connect }) {
  runFile = require('./output-store').resolve(runFile);
  const run = loadRun(runFile);
  if (!['planned','running','interrupted','error'].includes(run.status)) throw new Error('RUN_NOT_RECOVERABLE');
  const task = loadTestTask(require('./output-store').taskFile(run.test_task_id));
  if (hashDefinition(taskDefinition(task)) !== run.test_task_revision || task.definition_revision !== run.test_task_revision) throw new Error('RUN_TASK_REVISION_CHANGED');
  const plan = fixturePlan({ ...task, execution_policy: run.execution_policy }, environment);
  if (!plan) throw new Error('RUN_HAS_NO_FIXTURES');
  const runDirectory = path.dirname(path.resolve(runFile));
  const candidates = ['test-data','data-fixtures'].map(name => path.join(runDirectory,name))
    .filter(dir => fs.existsSync(dir) && fs.readdirSync(dir).some(f => f.endsWith('.json')));
  if (candidates.length > 1) throw Error('AMBIGUOUS_FIXTURE_MANIFEST_DIRECTORY');
  const directory = candidates[0] || path.join(runDirectory,'test-data');
  const files = fs.existsSync(directory) ? fs.readdirSync(directory).filter((f) => f.endsWith('.json')).sort().map((f) => path.join(directory, f)) : [];
  if (!files.length) throw new Error('NO_FIXTURE_MANIFEST: cannot infer cleanup ownership');
  // Validate every manifest before deleting anything. Never infer ownership from table names alone.
  for (const file of files) {
    const m = readDocument(file);
    if (m.run_id !== run.run_id || m.task_id !== task.test_task_id || m.definition_hash !== plan.definition_hash
      || m.target_hash !== plan.target_hash || hashDefinition(m.tables) !== hashDefinition(plan.tables)
      || m.schema_version !== 1 || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(m.lease || '')) {
      throw new Error('FIXTURE_RECOVERY_MANIFEST_MISMATCH');
    }
  }
  try {
    for (const file of files) await recoverFixtures({ task, environment, manifestFile:file, expectedRunId:run.run_id, connect });
  } catch (error) {
    // Refusing a live owner must leave that process's Run untouched.
    if (!/ACTIVE_PROCESS|LOCK_OWNER|EEXIST/.test(error.message)) recordRunFixtures(runFile, { status:'error', directory, recovery_required:true });
    throw error;
  }
  const recovered = recordFixtureRecovery(runFile, files);
  return { run_id: recovered.run_id, status: recovered.status, cleanup_status:'cleaned',
    reconcile_required:true, manifests:files, summary:recovered.summary };
}
module.exports = { recoverRunFixtures };
