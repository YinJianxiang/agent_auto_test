'use strict';

const path = require('node:path');
const { readDocument, resolveProjectPath, ROOT } = require('./common');
const store = require('./output-store');
const fs = require('node:fs');
const { loadRun } = require('./run-state');
const { loadTestTask } = require('./test-task-state');
const { environmentConfig } = require('./playwright-runner');
const { recoverResources, resourceSummary } = require('./business-resources');

async function main(args = process.argv.slice(2)) {
  const [command, runRef, manifestRef] = args;
  if (!['status', 'recover'].includes(command) || !runRef || !manifestRef) throw new Error('Usage: resources status|recover <run.yaml> <resources.json>');
  const run = loadRun(resolveProjectPath(runRef));
  const file = resolveProjectPath(manifestRef), ledger = readDocument(file);
  const attempt = run.results?.[ledger.owner?.case_id]?.attempts?.find(a => a.attempt_id === ledger.owner?.attempt_id);
  const evidenceRoot = path.join(ROOT, '.test-workbench', 'evidence');
  const relative = path.relative(evidenceRoot, file);
  if (ledger.owner?.run_id !== run.run_id || !attempt || fs.realpathSync(file) !== file) throw new Error('RESOURCE_RUN_MISMATCH');
  if (relative.startsWith('..') || path.isAbsolute(relative)) {
    const canonical = store.runFile(run.run_id);
    const number = run.results[ledger.owner.case_id].attempts.indexOf(attempt) + 1;
    const parts = path.relative(path.dirname(canonical), file).split(path.sep);
    const registered = attempt.actual?.business_resources?.file;
    if (resolveProjectPath(runRef) !== canonical || parts.length !== 5 || parts[0] !== 'cases' ||
        parts[2] !== `attempt-${String(number).padStart(3,'0')}` || parts[3] !== 'screenshots' ||
        parts[4] !== 'execution.resources.json' || !registered || resolveProjectPath(registered) !== file ||
        !attempt.evidence?.some(ref => typeof ref === 'string' && resolveProjectPath(ref) === file)) throw Error('RESOURCE_RUN_MISMATCH');
  }
  if (command === 'status') return resourceSummary(file);
  const task = loadTestTask(store.taskFile(run.test_task_id));
  for (const policy of [task.execution_policy, run.execution_policy]) {
    if (!policy?.allowed?.includes('api-write') || policy.forbidden?.includes('api-write')) throw new Error('RESOURCE_RECOVERY_NOT_AUTHORIZED');
  }
  const result = await recoverResources({ file, owner: ledger.owner, environment: environmentConfig(task.environment_ref) });
  // Historical test outcomes stay frozen. Recovery is a separate, linked receipt.
  require('./common').writeDocument(file.replace(/\.json$/, '') + `.recovery-${Date.now()}.json`, { recovered_at: new Date().toISOString(), ...result });
  return result;
}

if (require.main === module) main().then(result => console.log(JSON.stringify(result, null, 2))).catch(error => { console.error(error.code || error.message); process.exitCode = 1; });
module.exports = { main };
