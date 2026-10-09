'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { analyzeTapdUrl, saveAnalysisArtifact } = require('./requirement-analysis');
const { loadEnvFile } = require('./integrations/tapd');
const { sendAnalysis } = require('./integrations/feishu');
const { classifyRequirementSystem } = require('./system-routing');

function args(argv) {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (!token.startsWith('--')) { out._.push(token); continue; }
    const key = token.slice(2);
    const next = argv[i + 1];
    if (next && !next.startsWith('--')) { out[key] = next; i += 1; } else out[key] = true;
  }
  return out;
}

function usage() {
  console.log(`Usage:\n  npm run requirements -- analyze --tapd-url <url> [--analysis-url <url>] [--project-config <file>] [--env-file <file>] [--output <file>] [--notify-feishu]\n  npm run requirements -- classify (--file <requirement.md> | --text <requirement>) [--title <title>] [--visual-evidence <text>] [--project-config <file>]\n\nEnvironment:\n  TAPD_ACCESS_TOKEN or TAPD_API_USER/TAPD_API_PASSWORD\n  CHANGE_ANALYZE_URL (optional; otherwise deterministic requirement analysis is used)\n  FEISHU_APP_ID, FEISHU_APP_SECRET, FEISHU_RECEIVE_ID, FEISHU_RECEIVE_ID_TYPE (when notifying)`);
}

async function main() {
  const cli = args(process.argv.slice(2));
  if (cli._[0] === 'classify') {
    if (!cli.file && !cli.text) return usage();
    const content = cli.text || fs.readFileSync(path.resolve(cli.file), 'utf8');
    const classification = classifyRequirementSystem(
      { title: cli.title || (cli.file ? path.basename(cli.file) : 'inline requirement'), content },
      { visualEvidence: cli['visual-evidence'] ? [cli['visual-evidence']] : [], catalogRef: cli['project-config'] },
    );
    console.log(JSON.stringify(classification, null, 2));
    return;
  }
  if (cli._[0] !== 'analyze' || !cli['tapd-url']) return usage();
  if (cli['env-file']) loadEnvFile(path.resolve(cli['env-file']));
  const result = await analyzeTapdUrl(cli['tapd-url'], {
    analysisUrl: cli['analysis-url'],
    visualEvidence: cli['visual-evidence'] ? [cli['visual-evidence']] : [],
    projectConfig: cli['project-config'],
  });
  let feishuMessageId;
  if (cli['notify-feishu']) {
    feishuMessageId = await sendAnalysis({ analysis: result.analysis, source: result.source });
    result.feishu_message_id = feishuMessageId;
  }
  const output = cli.output ? saveAnalysisArtifact(result, cli.output) : null;
  console.log(JSON.stringify({ ...result, output: output ? path.relative(process.cwd(), output) : undefined }, null, 2));
}

main().catch((error) => { console.error(error.stack || error.message); process.exitCode = 1; });

