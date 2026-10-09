'use strict';
const path = require('node:path');
const { readDocument } = require('./common');
const { loadEnvFile } = require('./integrations/tapd');
const { loadTestTask } = require('./test-task-state');
const { recoverFixtures } = require('./data-fixtures');

async function main() {
  const [command, taskFile, environmentFile, manifestFile] = process.argv.slice(2);
  if (command === 'recover-run' && taskFile && environmentFile) {
    loadEnvFile();
    const result = await require('./run-fixture-recovery').recoverRunFixtures({ runFile:path.resolve(taskFile), environment:readDocument(path.resolve(environmentFile)) });
    result.report_file = require('./run-report').writeRunReport(path.resolve(taskFile));
    console.log(JSON.stringify(result, null, 2));
    return;
  }
  if (command !== 'cleanup' || !taskFile || !environmentFile || !manifestFile) throw new Error('Usage: node tools/fixture-cli.js recover-run <run.yaml> <environment.json> OR cleanup <task.yaml> <environment.json> <manifest.json>');
  loadEnvFile();
  const result = await recoverFixtures({ task: loadTestTask(path.resolve(taskFile)), environment: readDocument(path.resolve(environmentFile)), manifestFile: path.resolve(manifestFile) });
  console.log(JSON.stringify(result, null, 2));
}
if (require.main === module) main().catch((error) => { console.error(error.message); process.exitCode = 1; });
