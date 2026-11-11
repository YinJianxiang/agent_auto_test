'use strict';
const fs = require('node:fs'), path = require('node:path');
const { executeTool, catalog } = require('./tool-execution');
async function main() {
  const [command, flag, file] = process.argv.slice(2);
  if (command === 'list') { console.log(JSON.stringify(catalog, null, 2)); return; }
  if (!['run', 'inspect'].includes(command) || flag !== '--input' || !file) throw Error('Usage: tool-execution-cli.js list | run --input request.json | inspect --input invocation.json');
  const input = JSON.parse(fs.readFileSync(path.resolve(file), 'utf8').replace(/^\uFEFF/, ''));
  if (command === 'inspect') {
    console.log(JSON.stringify({ ...input, reconciliation_required: input.status === 'IN_PROGRESS' || input.reconciliation_required }, null, 2)); return;
  }
  const controller = new AbortController();
  const abort = () => controller.abort();
  process.once('SIGINT', abort); process.once('SIGTERM', abort);
  try {
    const result = await executeTool(input, { signal: controller.signal });
    console.log(JSON.stringify(result, null, 2)); process.exitCode = result.status === 'SUCCEEDED' ? 0 : 2;
  } finally { process.removeListener('SIGINT', abort); process.removeListener('SIGTERM', abort); }
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
