'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { readDocument, redact, ROOT, TASKS_ROOT } = require('./common');
const { createTestTask, validateTestTask, loadTestTask, listTestTasks } = require('./test-task-state');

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

function usage() {
  console.log(`Usage:\n  npm run tasks -- create --file <task.yaml>\n  npm run tasks -- validate <task.yaml>\n  npm run tasks -- show <task.yaml>\n  npm run tasks -- list`);
}

function main() {
  const cli = args(process.argv.slice(2));
  const command = cli._[0];
  if (!command) return usage();
  if (command === 'create') {
    if (!cli.file) throw new Error('--file is required');
    const input = readDocument(path.resolve(cli.file));
    const result = createTestTask(input, TASKS_ROOT);
    console.log(JSON.stringify({ created: true, file: result.file, test_task_id: result.task.test_task_id, definition_revision: result.task.definition_revision }, null, 2));
    return;
  }
  if (command === 'validate') {
    const file = cli._[1];
    if (!file) throw new Error('task file is required');
    const value = readDocument(path.resolve(file));
    const result = validateTestTask(value, { resolveSource: true, projectRoot: ROOT });
    console.log(JSON.stringify(result, null, 2));
    if (!result.valid) process.exitCode = 1;
    return;
  }
  if (command === 'show') {
    const file = cli._[1];
    if (!file) throw new Error('task file is required');
    console.log(JSON.stringify(redact(loadTestTask(path.resolve(file))), null, 2));
    return;
  }
  if (command === 'list') {
    console.log(JSON.stringify(listTestTasks(), null, 2));
    return;
  }
  usage();
}

try { main(); } catch (error) { console.error(error.message); process.exitCode = 1; }
