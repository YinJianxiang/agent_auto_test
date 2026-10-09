'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { ROOT, resolveProjectPath, sha256File, writeDocument } = require('./common');
const { loadCaseSource, executableIssues } = require('./case-source');
const { actionValidationIssues } = require('./action-contract');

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

function scaffold(cli) {
  if (!cli.output || !cli.id || !cli.title) throw new Error('--output, --id and --title are required');
  const actions = [];
  if (cli.url) actions.push({ action: 'goto', url: cli.url });
  if (cli['expect-selector'] && cli['expect-text']) {
    actions.push({ action: 'expect-text', selector: cli['expect-selector'], text: cli['expect-text'], screenshot: true });
  }
  const source = {
    schema_version: 1,
    cases: [{
      case_id: cli.id,
      title: cli.title,
      steps: cli.steps ? JSON.parse(cli.steps) : ['补充业务步骤'],
      expected: cli.expected || cli['expect-text'] || '补充预期结果',
      actions,
    }],
  };
  const output = resolveProjectPath(cli.output);
  if (fs.existsSync(output) && !cli.force) throw new Error(`CASE_SOURCE_EXISTS: ${cli.output}`);
  writeDocument(output, source);
  return { output, revision: `sha256:${sha256File(output)}`, case_ids: [cli.id] };
}

function main() {
  const cli = args(process.argv.slice(2));
  const command = cli._[0];
  if (command === 'scaffold') {
    console.log(JSON.stringify(scaffold(cli), null, 2));
    return;
  }
  if (command === 'validate') {
    const ref = cli._[1];
    if (!ref) throw new Error('case source is required');
    const source = loadCaseSource(ref);
    const cases = source.cases.map((item) => {
      const issues = [...executableIssues(item), ...actionValidationIssues(item.actions)];
      return { case_id: item.case_id, executable: issues.length === 0, issues };
    });
    console.log(JSON.stringify({ ref, revision: source.revision, valid: cases.every((item) => item.executable), cases }, null, 2));
    if (!cases.every((item) => item.executable)) process.exitCode = 1;
    return;
  }
  if (command === 'hash') {
    const ref = cli._[1];
    if (!ref) throw new Error('case source is required');
    console.log(`sha256:${sha256File(resolveProjectPath(ref))}`);
    return;
  }
  console.log(`Usage:\n  npm run cases -- scaffold --output cases/executable/example.json --id CASE-001 --title "标题" --url / --expect-selector body --expect-text Demo\n  npm run cases -- validate cases/executable/example.json\n  npm run cases -- hash cases/executable/example.json`);
}

try { main(); } catch (error) { console.error(error.message); process.exitCode = 1; }

