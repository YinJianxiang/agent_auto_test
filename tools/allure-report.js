'use strict';

const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { ROOT, readDocument, writeDocument, sha256File, sha256Text, redact } = require('./common');

const outcomeStatus = { PASS: 'passed', FAIL: 'failed', ERROR: 'broken', BLOCKED: 'skipped', NO_DATA: 'skipped', SKIPPED: 'skipped' };
const businessLabel = { passed: '业务检查通过', partial: '部分验证通过', failed: '业务断言失败', blocked: '未执行／阻塞', 'not-evaluated': '业务覆盖未评估' };

function scrub(value) {
  let text = typeof value === 'string' ? value : JSON.stringify(redact(value), null, 2);
  for (const [key, secret] of Object.entries(process.env)) {
    if (secret && /PASSWORD|PASSWD|SECRET|TOKEN|COOKIE|AUTHORIZATION|LOGIN_CODE/i.test(key)) text = text.split(secret).join('[REDACTED]');
  }
  return text;
}

function localFile(ref) {
  if (typeof ref !== 'string' || /^[a-z]+:\/\//i.test(ref)) return null;
  const file = require('./output-store').resolve(path.resolve(ROOT, ref));
  const relative = path.relative(ROOT, file);
  return relative && !relative.startsWith('..') && !path.isAbsolute(relative) && fs.existsSync(file) ? file : null;
}

function resultModel({ testCase, run, attempt, assessment = {}, sourceVerified }) {
  const execution = attempt?.completed_at ? attempt.outcome : 'NOT_RUN';
  if (testCase.metadata?.verification) {
    const checked = require('./business-verification').assessCase(testCase, attempt, { run, sourceVerified });
    const status = ['passed', 'partial', 'failed'].includes(checked.status) ? checked.status : 'not-evaluated';
    // An explicit partial assessment may narrow the claim, never widen it.
    const narrowed = assessment.status === 'partial' && execution === 'PASS'
      && (status === 'passed' || status === 'not-evaluated' && testCase.metadata.verification.level !== 'business');
    if (!narrowed) assessment = { ...assessment, status,
      reason: status === 'not-evaluated' && assessment.status === status
        ? assessment.reason || checked.reason : checked.reason };
  }
  const business = assessment.status || 'not-evaluated';
  if (!Object.hasOwn(businessLabel, business)) throw new Error(`INVALID_BUSINESS_ASSESSMENT: ${business}`);
  if (business === 'passed' && execution !== 'PASS') throw new Error(`BUSINESS_PASS_REQUIRES_EXECUTION_PASS: ${testCase.case_id}`);
  let status = outcomeStatus[execution] || 'skipped';
  if (business === 'partial' && execution === 'PASS') status = 'broken';
  if (business === 'blocked' && !attempt) status = 'skipped';
  const message = business === 'partial' && execution === 'PASS'
    ? `PARTIAL_VERIFICATION: ${assessment.reason || '存在尚未验证的业务范围'}`
    : assessment.reason || attempt?.actual?.message || '尚未执行，没有通过证据';
  const name = `${testCase.case_id} — ${testCase.title || testCase.case_id}`;
  const identity = `${assessment.requirement_id || 'Harness'}:${testCase.case_id}`;
  const uuid = sha256Text(`${run?.run_id || 'not-run'}:${testCase.case_id}:${attempt?.attempt_id || 'none'}`).slice(0, 32);
  const model = {
    uuid, name, fullName: identity, historyId: sha256Text(identity), testCaseId: sha256Text(identity),
    status, stage: attempt?.completed_at ? 'finished' : 'pending',
    statusDetails: { message: scrub(message) },
    description: scrub(`预期：${testCase.expected || '未提供'}\n业务判定：${businessLabel[business]}\n执行结果：${execution}\n验证范围：${testCase.metadata?.binding_scope || assessment.scope || '以已绑定断言为准；需求完整覆盖未评估'}\n结论说明：${assessment.reason || '执行通过不代表需求完整覆盖'}\n冻结用例版本：${sourceVerified === true ? '已核对' : sourceVerified === false ? '原文件版本不匹配，只展示已记录的步骤证据' : '未关联执行版本'}`),
    labels: [
      { name: 'parentSuite', value: assessment.title || 'Harness 自动化执行' },
      { name: 'suite', value: testCase.module || '未分组' },
      { name: 'subSuite', value: businessLabel[business] },
      { name: 'tag', value: businessLabel[business] },
      { name: 'framework', value: 'Harness Playwright' },
      { name: 'language', value: 'javascript' },
    ],
    parameters: [{ name: '执行结果', value: execution }, { name: '业务判定', value: businessLabel[business] },
      ...(run ? [{ name: 'Run', value: run.run_id }, { name: '环境', value: run.environment_ref || 'unknown' }] : [])],
    steps: [], attachments: [], links: [],
  };
  if (attempt?.started_at) model.start = Date.parse(attempt.started_at);
  if (attempt?.completed_at) model.stop = Date.parse(attempt.completed_at);
  const recorded = attempt?.actual?.step_evidence || [];
  const indexes = sourceVerified && testCase.actions?.length
    ? testCase.actions.map((_action, index) => index)
    : [...new Set([...recorded.filter(e => e.kind !== 'final').map(e => e.index),
      ...(Number.isInteger(attempt?.actual?.failed_step) ? [attempt.actual.failed_step] : [])])].sort((a, b) => a - b);
  model.steps = indexes.map(index => {
    const failed = attempt?.actual?.failed_step;
    const action = sourceVerified ? testCase.actions[index]?.action : recorded.find(e => e.index === index)?.action;
    return { name: `第 ${index + 1} 步：${action || '已记录的操作'}`, status: failed === index ? outcomeStatus[execution] || 'broken'
      : execution === 'PASS' || (Number.isInteger(failed) && index < failed) ? 'passed' : 'skipped',
      stage: 'finished', attachments: [], index };
  });
  return model;
}

function writeResult(input, outputDir) {
  fs.mkdirSync(outputDir, { recursive: true });
  const model = resultModel(input);
  for (const ref of [...new Set(input.attempt?.evidence || [])]) {
    const file = localFile(ref);
    if (!file || !['.png', '.jpg', '.jpeg', '.webp', '.json'].includes(path.extname(file).toLowerCase())) continue;
    const source = `${sha256Text(ref).slice(0, 32)}-attachment${path.extname(file)}`;
    fs.copyFileSync(file, path.join(outputDir, source));
    const recorded = input.attempt.actual?.step_evidence?.find(step => step.file === ref);
    const attachment = { name: recorded?.kind === 'final' ? '结束截图' : recorded?.kind === 'failure' ? '失败现场' : '步骤截图',
      source, type: path.extname(file) === '.json' ? 'application/json' : path.extname(file) === '.png' ? 'image/png' : path.extname(file) === '.webp' ? 'image/webp' : 'image/jpeg' };
    const step = recorded?.kind !== 'final' && model.steps.find(step => step.index === recorded?.index);
    (step ? step.attachments : model.attachments).push(attachment);
  }
  const actualFile = `${model.uuid}-attachment.json`;
  fs.writeFileSync(path.join(outputDir, actualFile), scrub({ run_id: input.run?.run_id, case_id: input.testCase.case_id,
    attempt_id: input.attempt?.attempt_id, execution_outcome: input.attempt?.outcome || 'NOT_RUN',
    source_verified: input.sourceVerified, assessment: input.assessment, actual: input.attempt?.actual || null }) + '\n');
  model.attachments.push({ name: '执行与业务判定依据', source: actualFile, type: 'application/json' });
  model.steps.forEach(step => { delete step.index; });
  writeDocument(path.join(outputDir, `${model.uuid}-result.json`), model);
  return model;
}

function runContext(runFile) {
  const run = readDocument(path.resolve(runFile));
  const task = readDocument(require('./output-store').taskFile(run.test_task_id));
  const file = localFile(task.case_source.ref);
  const verified = !!file && `sha256:${sha256File(file)}` === run.case_source_revision;
  return { run, task, source: verified ? readDocument(file) : null, verified };
}

function launchFiles(outputDir, title) {
  writeDocument(path.join(outputDir, 'categories.json'), [
    { name: '部分验证通过：仍有业务待确认项', matchedStatuses: ['broken'], messageRegex: 'PARTIAL_VERIFICATION:.*' },
    { name: '断言失败', matchedStatuses: ['failed'] },
    { name: '执行错误', matchedStatuses: ['broken'], messageRegex: '(?!PARTIAL_VERIFICATION:).*' },
  ]);
  writeDocument(path.join(outputDir, 'executor.json'), { name: '本地 Harness', type: 'local', reportName: title });
  fs.writeFileSync(path.join(outputDir, 'environment.properties'), 'Framework=Harness Playwright\nCoverage=Execution PASS does not imply full business verification\n');
}

function exportRun(runFile, outputDir = path.join(path.dirname(require('./output-store').resolve(runFile)), 'allure-results')) {
  outputDir = require('./output-store').resolve(outputDir);
  const context = runContext(runFile);
  const cases = context.source?.cases.filter(c => context.task.selection.mode !== 'ids' || context.task.selection.case_ids.includes(c.case_id))
    || Object.keys(context.run.results || {}).map(case_id => ({ case_id, title: case_id }));
  const results = cases.map(testCase => writeResult({ testCase, run: context.run,
    attempt: context.run.results?.[testCase.case_id]?.attempts?.at(-1), sourceVerified: context.verified }, outputDir));
  launchFiles(outputDir, context.task.title);
  return { outputDir, cases: results.length };
}

function exportAssessment(manifestFile, outputDir) {
  outputDir = require('./output-store').resolve(outputDir);
  const manifest = readDocument(path.resolve(manifestFile));
  const source = readDocument(path.resolve(ROOT, manifest.case_source));
  if (manifest.case_source_revision && manifest.case_source_revision !== `sha256:${sha256File(path.resolve(ROOT, manifest.case_source))}`) throw new Error('ASSESSMENT_CASE_SOURCE_CHANGED');
  const cache = new Map();
  const results = source.cases.map(spec => {
    const assessment = manifest.assessments?.[spec.case_id] || { status: 'blocked', reason: '未关联执行记录' };
    let context;
    if (assessment.run_file) {
      if (!cache.has(assessment.run_file)) cache.set(assessment.run_file, runContext(path.resolve(ROOT, assessment.run_file)));
      context = cache.get(assessment.run_file);
      if (!context.run.results?.[spec.case_id]) throw new Error(`CASE_NOT_IN_RUN: ${spec.case_id}`);
    }
    const frozen = context?.source?.cases.find(c => c.case_id === spec.case_id);
    return writeResult({ testCase: frozen || spec, run: context?.run,
      attempt: context?.run.results?.[spec.case_id]?.attempts?.at(-1), sourceVerified: context?.verified,
      assessment: { ...assessment, title: manifest.title, requirement_id: manifest.requirement_id } }, outputDir);
  });
  launchFiles(outputDir, manifest.title);
  return { outputDir, cases: results.length, statuses: results.reduce((counts, result) => ({ ...counts, [result.status]: (counts[result.status] || 0) + 1 }), {}) };
}

function serve(reportDir, port = 5055) {
  const root = path.resolve(reportDir);
  http.createServer((request, response) => {
    try {
      const pathname = decodeURIComponent(new URL(request.url, 'http://localhost').pathname);
      const file = path.resolve(root, '.' + (pathname === '/' ? '/index.html' : pathname));
      if (!file.startsWith(root + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) { response.writeHead(404); response.end(); return; }
      const types = { '.html': 'text/html', '.js': 'application/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png' };
      response.setHeader('Content-Type', types[path.extname(file)] || 'application/octet-stream');
      fs.createReadStream(file).pipe(response);
    } catch { response.writeHead(400); response.end(); }
  }).listen(port, '127.0.0.1', () => console.log(`Allure: http://127.0.0.1:${port}`));
}

if (require.main === module) {
  require('./integrations/tapd').loadEnvFile();
  const command = process.argv[2];
  const args = {};
  for (let i = 3; i < process.argv.length; i += 2) args[process.argv[i].replace(/^--/, '')] = process.argv[i + 1];
  if (command === 'serve') serve(args.report, Number(args.port || 5055));
  else if (command === 'export' && args.manifest) console.log(JSON.stringify(exportAssessment(args.manifest, path.resolve(args.output || `.test-workbench/allure/${Date.now()}/results`)), null, 2));
  else if (command === 'export' && args.run) console.log(JSON.stringify(exportRun(args.run, args.output && path.resolve(args.output)), null, 2));
  else { console.error('Use export --run <run.yaml> | export --manifest <assessment.json> --output <dir> | serve --report <dir> --port <port>'); process.exitCode = 1; }
}

module.exports = { resultModel, writeResult, exportRun, exportAssessment };
