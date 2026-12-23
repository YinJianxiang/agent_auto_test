'use strict';

const store = require('./output-store');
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
  console.log(`Usage:\n  npm run requirements -- rules-init --evidence <fetched.json> --output <rules.json>\n  npm run requirements -- rules-check --file <rules.json> [--previous <old-rules.json>] [--output <review.json>]\n  npm run requirements -- fetch --url <TAPD-or-DingTalk-url> [--env-file <file>] [--output <file>]\n  npm run requirements -- analyze --tapd-url <url> [--project-config <file>] [--env-file <file>] [--output <file>] [--notify-feishu]\n  npm run requirements -- classify (--file <requirement.md> | --text <requirement>) [--title <title>] [--visual-evidence <text>] [--project-config <file>]\n\nEnvironment:\n  TAPD_ACCESS_TOKEN or TAPD_API_USER/TAPD_API_PASSWORD\n  FEISHU_APP_ID, FEISHU_APP_SECRET, FEISHU_RECEIVE_ID, FEISHU_RECEIVE_ID_TYPE (when notifying)`);
}

async function main() {
  const cli = args(process.argv.slice(2));
  for (const key of ['file','evidence','output','previous','reference-links','assets-dir','images-dir']) {
    if (typeof cli[key] === 'string') cli[key] = store.resolve(path.resolve(cli[key]));
  }
  if (cli._[0] === 'rules-init') {
    if (!cli.evidence || !cli.output) throw Error('Usage: requirements rules-init --evidence <fetched.json> --output <rules.json>');
    console.log(JSON.stringify(require('./requirement-understanding').scaffoldUnderstanding(path.resolve(cli.evidence), path.resolve(cli.output), { title: cli.title }), null, 2));
    return;
  }
  if (cli._[0] === 'rules-check') {
    if (!cli.file) throw Error('Usage: requirements rules-check --file <rules.json> [--previous <rules.json>] [--output <review.json>]');
    const file = path.resolve(cli.file), catalog = JSON.parse(fs.readFileSync(file, 'utf8'));
    const { report } = require('./requirement-understanding').inspectUnderstanding(catalog, { catalogFile: file,
      previous: cli.previous ? JSON.parse(fs.readFileSync(path.resolve(cli.previous), 'utf8')) : undefined });
    if (cli.output) saveAnalysisArtifact(report, cli.output);
    console.log(JSON.stringify(report, null, 2)); process.exitCode = report.status === 'RULES_REVIEWED' ? 0 : 1;
    return;
  }
  if (cli._[0] === 'fetch') {
    if (!cli.url) throw Error('Usage: npm run requirements -- fetch --url <TAPD or DingTalk URL> [--output <file>] [--env-file <file>]');
    if (cli['env-file']) loadEnvFile(path.resolve(cli['env-file']));
    const automatic=!cli.output;
    if (cli.output) cli.output=store.resolve(path.resolve(cli.output));
    const managed=automatic || store.owner(cli.output)?.key===store.identity(cli.url);
    const reserveAssets=title=>{
      if (managed && title && store.titlePlan(cli.url,title)) {
        store.promoteTitle(cli.url,title);
        if (cli.output) cli.output=store.resolve(cli.output);
      }
      if (!cli.output) {
        const item=store.requirement({key:cli.key,url:cli.url,title:title||cli.title,category:cli.category});
        cli.output=path.join(store.allocate(store.area(item,'docs'),'v'),'document.json');
      }
      return store.resolve(path.resolve(cli['assets-dir'] || cli.output+'.assets'));
    };
    const maxDocuments = cli['max-documents'] ? Number(cli['max-documents']) : undefined;
    if (maxDocuments !== undefined && (!Number.isInteger(maxDocuments) || maxDocuments < 1 || maxDocuments > 100)) throw Error('--max-documents must be an integer from 1 to 100');
    const result = await require('./requirement-document').fetchRequirementDocument(cli.url, {
      reserveAssets:managed?reserveAssets:undefined,
      referenceLinks: cli['reference-links'] ? JSON.parse(fs.readFileSync(path.resolve(cli['reference-links']), 'utf8')) : undefined,
      assetDir: cli['assets-dir'] ? path.resolve(cli['assets-dir']) : cli.output ? path.resolve(cli.output + '.assets') : undefined,
      maxDocuments,
      previous: cli.previous ? JSON.parse(fs.readFileSync(path.resolve(cli.previous), 'utf8')) : undefined,
    });
    if (!cli.output) reserveAssets(); // failed fetch still gets a traceable receipt
    result.review_entry = require('./requirement-document').writeReviewBundle(result, cli.output);
    const output = saveAnalysisArtifact(result, cli.output);
    console.log(JSON.stringify({ ...result, output }, null, 2));
    process.exitCode = result.status === 'READY_FOR_CODEX' ? 0 : result.status === 'PARTIAL' ? 1 : 2;
    return;
  }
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
  if (!cli.output) {
    const item = store.requirement({key:cli.key,url:cli['tapd-url'],title:cli.title,category:cli.category || 'analysis'});
    cli.output = path.join(store.allocate(store.area(item,'analysis','analyses'),'v'),'analysis.json');
  }
  const result = await analyzeTapdUrl(cli['tapd-url'], {
    visualEvidence: cli['visual-evidence'] ? [cli['visual-evidence']] : [],
    projectConfig: cli['project-config'],
    imageDir: cli['images-dir'] || (cli.output ? path.resolve(cli.output + '.images') : undefined),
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
