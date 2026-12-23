'use strict';

const path = require('node:path');
const { executeRun } = require('./playwright-runner');
const { sendAnalysis } = require('./integrations/feishu');
const { loadEnvFile } = require('./integrations/tapd');
const { writeRunReport } = require('./run-report');

function args(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (!token.startsWith('--')) continue;
    const key = token.slice(2);
    const next = argv[i + 1];
    if (next && !next.startsWith('--')) { out[key] = next; i += 1; }
    else out[key] = true;
  }
  return out;
}

function usage() {
  console.log(`Usage:\n  npm run execute -- --run <run.yaml> [--dry-run] [--case-id <id>] [--concurrency 1..8] [--base-url <url>] [--notify-feishu]`);
}

async function main() {
  loadEnvFile();
  const cli = args(process.argv.slice(2));
  if (cli.headed) console.warn('已忽略 --headed，浏览器仅使用无头模式。');
  if (!cli.run) return usage();
  let result;
  try { result = await executeRun({
    runFile: path.resolve(cli.run), dryRun: Boolean(cli['dry-run']),
    caseId: cli['case-id'], baseURL: cli['base-url'],
    concurrency: cli.concurrency === undefined ? undefined : Number(cli.concurrency),
  }); } catch (error) {
    if (!cli['dry-run']) {
      try { console.error(`测试报告：${writeRunReport(path.resolve(cli.run))}`); }
      catch (reportError) { console.error(`报告生成失败：${reportError.message}`); }
      try { console.error(`Allure 结果：${require('./allure-report').exportRun(path.resolve(cli.run)).outputDir}`); }
      catch (reportError) { console.error(`Allure 导出失败：${reportError.message}`); }
    }
    throw error;
  }
  if (!result.dry_run && !result.report_file) result.report_file = writeRunReport(path.resolve(cli.run));
  if (!result.dry_run) result.allure_results = require('./allure-report').exportRun(path.resolve(cli.run)).outputDir;
  if (cli['notify-feishu'] && !result.dry_run) {
    result.feishu_message_id = await sendAnalysis({
      analysis: { result: { message_type: 'final', summary: `Playwright Run ${result.run_id}: ${result.status}, ${result.summary?.outcome}` } },
      taskId: result.run_id, runResult: result,
    });
  }
  console.log(JSON.stringify(result, null, 2));
  if (!result.dry_run && ['FAIL', 'ERROR', 'BLOCKED'].includes(result.summary?.outcome)) process.exitCode = 1;
}

main().catch((error) => { console.error(error.stack || error.message); process.exitCode = 1; });
