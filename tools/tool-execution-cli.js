'use strict';
const { readText } = require('./common');
const { executeTool, catalog, flushToolReports } = require('./tool-execution');
async function main() {
  const [command, flag, file, ...extra] = process.argv.slice(2);
  if (command === 'list') { console.log(JSON.stringify(catalog, null, 2)); return; }
  if (command === 'flush' && flag === '--requirement-dir' && file && !extra.length) {
    console.log(JSON.stringify(flushToolReports(file), null, 2)); return;
  }
  const deferReports = command === 'run' && extra.length === 1 && extra[0] === '--defer-reports';
  if (!['run', 'inspect'].includes(command) || flag !== '--input' || !file || (extra.length && !deferReports)) throw Error('Usage: tool-execution-cli.js list | run --input request.json [--defer-reports] | flush --requirement-dir directory | inspect --input invocation.json');
  const input = JSON.parse(readText(file));
  if (command === 'inspect') {
    console.log(JSON.stringify({ ...input, reconciliation_required: input.status === 'IN_PROGRESS' || input.reconciliation_required }, null, 2)); return;
  }
  const controller = new AbortController();
  const abort = () => controller.abort();
  process.once('SIGINT', abort); process.once('SIGTERM', abort);
  try {
    const result = await executeTool(input, { signal: controller.signal, deferReports });
    console.log(JSON.stringify(result, null, 2)); process.exitCode = result.status === 'SUCCEEDED' ? 0 : 2;
  } finally { process.removeListener('SIGINT', abort); process.removeListener('SIGTERM', abort); }
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
