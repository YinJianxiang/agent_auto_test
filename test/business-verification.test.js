'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { ROOT, writeDocument, readDocument, sha256File, hashDefinition } = require('../tools/common');
const { compileRequirementContract, contractIssues } = require('../tools/requirement-contract');
const { verificationIssues, assessCase: assessCaseRaw, assessRun: assessRunRaw, caseRevision } = require('../tools/business-verification');
const assessCase = (c, attempt, options = {}) => assessCaseRaw(c, attempt, { sourceVerified: true, run: { status: 'completed' }, ...options });
const assessRun = (source, cases, run) => assessRunRaw(source, cases, run, { sourceVerified: true });
const { executableIssues, parseJsonSource } = require('../tools/case-source');
const { generateCaseSource } = require('../tools/case-generator');
const { createTestTask } = require('../tools/test-task-state');
const { createRun } = require('../tools/run-state');
const { resultModel } = require('../tools/allure-report');
const { analyzeRequirement } = require('../tools/requirement-analysis');

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rule-contract-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'requirement.md');
  fs.writeFileSync(file, '筛选仅返回ID=a且金额等于2的记录。\n空结果显示暂无数据。\n');
  const review = { status: 'confirmed', reviewer: 'AI test reviewer', reason: '按原文逐条核对，无新增业务限制' };
  const rules = [{ id: 'FILTER', module: '查询', expected: '仅显示a且金额2', preconditions: ['样本a可见'], inputs: ['a'],
    evidence_refs: [{ file, line: 1, quote: 'ID=a且金额等于2' }], review },
  { id: 'EMPTY', module: '查询', expected: '显示暂无数据', preconditions: [], inputs: [],
    evidence_refs: [{ file, line: 2, quote: '空结果显示暂无数据' }], review }];
  const catalog = { complete: true, documents: [{ file }], rules };
  const contract = compileRequirementContract(catalog);
  const c = { case_id: 'FILTER-CASE', title: '筛选与金额', steps: ['读取样本', '核对筛选记录'], expected: '仅返回a且金额2', actions: [
    { action: 'goto', url: 'data:text/html,<table><thead><tr><th>ID</th><th>Amount</th></tr></thead><tbody><tr><td>a</td><td>2</td></tr></tbody></table>' },
    { action: 'expect-table-records', selector: 'table', keyColumns: ['ID'], records: [{ ID: 'a', Amount: 2 }] }],
  metadata: { requirement_contract: contract, rule_ids: ['FILTER'], case_layer: 'module', verification: { level: 'business', bindings: [
    { rule_id: 'FILTER', kind: 'positive', assertion_indices: [1], review,
      oracle: { kind: 'requirement', description: '原文独立指定样本ID及金额，不从实际表格回填', rule_ids: ['FILTER'] } }], limitations: [] } } };
  const attempt = () => ({ attempt_id: 'A1', outcome: 'PASS', evidence_mode: 'live', completed_at: '2026-10-14T00:00:00Z',
    actual: { case_revision: caseRevision(c), action_results: c.actions.map((action, index) => ({ index, action: action.action, execution_status: 'passed', action_revision: hashDefinition(action) })) } });
  return { dir, file, rules, catalog, contract, c, attempt };
}

test('navigation failures never become business failures; only a failed bound assertion can fail a rule', t => {
  const f = fixture(t);
  for (const phase of ['navigation', 'page-ready', 'cleanup']) {
    const attempt = f.attempt();
    attempt.outcome = 'FAIL';
    attempt.actual.failure_phase = phase;
    attempt.actual.failed_step = 1;
    attempt.actual.action_results = [];
    assert.equal(assessCase(f.c, attempt).status, 'unverified');
  }
  const attempt = f.attempt();
  attempt.outcome = 'FAIL'; attempt.actual.failure_phase = 'business'; attempt.actual.failed_step = 1;
  assert.equal(assessCase(f.c, attempt).status, 'failed');
  attempt.actual.failed_step = 0;
  assert.equal(assessCase(f.c, attempt).status, 'unverified');
});

test('requirement inventory keeps more than twelve candidate rules, original line positions and unresolved images/links', () => {
  const content = [...Array.from({ length: 40 }, (_, i) => `支持条件${i + 1}`), '非关键词业务条件', '![原型](https://example.test/image.png)', '[附件](https://example.test/spec)'].join('\n');
  const result = analyzeRequirement({ title: '长需求', content });
  assert.equal(result.result.test_scope.length, 40);
  assert.equal(result.requirement_inventory.lines.length, 43);
  assert.equal(result.requirement_inventory.lines[40].line, 41);
  assert.equal(result.requirement_inventory.links.length, 2);
  assert.equal(result.requirement_inventory.complete, false);
  assert.equal(result.requirement_inventory.truncated, false);
});

test('confirmed rules pin matching quotations and source coverage; incomplete evidence never becomes a complete inventory', t => {
  const f = fixture(t);
  assert.equal(f.contract.inventory_complete, true);
  assert.deepEqual(contractIssues(f.contract), []);
  const bad = structuredClone(f.catalog); bad.rules[0].evidence_refs[0].quote = '不存在的预期';
  assert.equal(compileRequirementContract(bad).inventory_complete, false);
  assert.match(compileRequirementContract(bad).rules[0].issues.join(), /SOURCE_QUOTE_MISMATCH/);
  const assumed = structuredClone(f.catalog); assumed.rules[0].assumption = '猜测固定日期';
  assert.equal(compileRequirementContract(assumed).rules[0].status, 'needs-review');
  const omitted = { ...f.catalog, rules: [f.rules[0]] };
  assert.deepEqual(compileRequirementContract(omitted).documents[0].uncovered_lines, [2]);
  fs.appendFileSync(f.file, '\n![原型](https://example.test/image.png)\n');
  assert.match(contractIssues(f.contract).join(), /RULE_SOURCE_CHANGED/);
  const linked = compileRequirementContract(f.catalog);
  assert.equal(linked.inventory_complete, false);
  assert.deepEqual(linked.documents[0].unresolved_links, ['https://example.test/image.png']);
});

test('context exclusions require explicit review and image evidence changes invalidate the rule contract', t => {
  const f = fixture(t), image = path.join(f.dir, 'image.png');
  fs.writeFileSync(image, 'image-version-1');
  fs.appendFileSync(f.file, '![图](image.png)\n');
  f.catalog.documents[0].context = [{ line: 3, end_line: 3, reviewer: 'AI', reason: '图片入口，内容已独立分析' }];
  f.catalog.documents[0].links = [{ url: 'image.png', status: 'reviewed', file: image, reviewer: 'AI', reason: '原型已核对' }];
  const contract = compileRequirementContract(f.catalog);
  assert.equal(contract.inventory_complete, true);
  fs.writeFileSync(image, 'image-version-2');
  assert.match(contractIssues(contract).join(), /RULE_SOURCE_CHANGED/);
});

test('business gate requires per-rule assertion bindings and an independent nonempty sample', t => {
  const { c } = fixture(t);
  assert.deepEqual(verificationIssues(c), []);
  c.actions[1] = { action: 'assert-all-rows', selector: 'table', column: 'ID', value: 'a' };
  assert.match(verificationIssues(c).join(), /KNOWN_NONEMPTY_RECORDS_REQUIRED/);
  c.metadata.verification.bindings[0].assertion_indices = [0];
  assert.match(verificationIssues(c).join(), /BUSINESS_ASSERTION_INDICES_REQUIRED/);
  c.metadata.verification.bindings = [];
  assert.match(executableIssues(c).join(), /BUSINESS_BINDINGS_REQUIRED/);
});

test('actual response copied as expected and unconfirmed rules cannot qualify as business verification', t => {
  const { c } = fixture(t);
  c.actions[1].records[0].Amount = '${RESULT:api.rows.0.amount}';
  assert.match(verificationIssues(c).join(), /INDEPENDENT_EXPECTED_VALUE_REQUIRED/);
  c.metadata.requirement_contract.rules[0].status = 'needs-review';
  assert.match(verificationIssues(c).join(), /RULE_CONTRACT_CHANGED.*CONFIRMED_RULE_REQUIRED/);
  c.metadata.verification.level = 'observation';
  assert.deepEqual(verificationIssues(c), []);
  assert.equal(assessCase(c, { completed_at: 'now', outcome: 'PASS' }).status, 'not-evaluated');
});

test('positive, empty and boundary contracts require appropriate samples and exclusion checks', t => {
  const { c } = fixture(t), binding = c.metadata.verification.bindings[0];
  binding.kind = 'empty';
  assert.match(verificationIssues(c).join(), /EMPTY_RESULT_ASSERTION_REQUIRED/);
  c.actions[1] = { action: 'expect-count', selector: 'tbody tr', value: 0 };
  assert.deepEqual(verificationIssues(c), []);
  binding.kind = 'positive';
  assert.match(verificationIssues(c).join(), /KNOWN_NONEMPTY_RECORDS_REQUIRED/);
  binding.kind = 'boundary';
  binding.included_keys = ['a']; binding.excluded_keys = ['b'];
  c.actions = [{ action: 'expect-table-records', selector: '#samples', keyColumns: ['ID'], records: [{ ID: 'a' }, { ID: 'b' }] },
    { action: 'expect-table-records', selector: '#filtered', keyColumns: ['ID'], records: [{ ID: 'a' }] },
    { action: 'expect-count', selector: '#filtered tr[data-id="b"]', value: 0 }];
  binding.assertion_indices = [1, 2];
  assert.match(verificationIssues(c).join(), /BOUNDARY_SAMPLE_EXISTENCE_REQUIRED/);
  binding.sample_indices = [0];
  assert.deepEqual(verificationIssues(c), []);
  c.actions[0].records.pop();
  assert.match(verificationIssues(c).join(), /BOUNDARY_SAMPLE_KEYS_NOT_VERIFIED/);
});

test('calculation contracts require field mapping, precision, null policy; exports must bind the current download and values', t => {
  const { c } = fixture(t), binding = c.metadata.verification.bindings[0];
  binding.kind = 'calculation';
  assert.match(verificationIssues(c).join(), /CALCULATION_CONTRACT_REQUIRED/);
  Object.assign(binding.oracle, { kind: 'formula', formula: 'count * 2', field_mapping: { count: 'prepared_count' }, precision: 'integer', null_policy: 'zero' });
  assert.deepEqual(verificationIssues(c), []);
  binding.kind = 'export';
  c.actions[1] = { ...c.actions[1], action: 'expect-file-records', fileFrom: 'file' };
  assert.match(verificationIssues(c).join(), /CURRENT_DOWNLOAD_REQUIRED/);
  c.actions[0] = { action: 'download', selector: '#export', saveAs: 'file' };
  assert.deepEqual(verificationIssues(c), []);
});

test('API and database record oracles require known rows and independently reject wrong IDs, wrong values and empty positives', t => {
  const { c } = fixture(t);
  const { assertApiResponse, assertDatabaseResult } = require('../tools/playwright-runner');
  const spec = { keyColumns: ['ID'], rows: [{ ID: 'a', Amount: 2 }] };
  c.actions[1] = { action: 'api-request', url: '${ENV:TEST_BASE_URL}/records', expect: { records: { ...spec, path: 'data.items' } } };
  assert.deepEqual(verificationIssues(c), []);
  for (const rows of [[], [{ ID: 'b', Amount: 2 }], [{ ID: 'a', Amount: 99 }]]) {
    assert.throws(() => assertApiResponse({ status: 200, json: { data: { items: rows } } }, c.actions[1]), /ASSERTION_FAILED/);
    assert.throws(() => assertDatabaseResult({ rows, rowCount: rows.length }, { expect: { records: spec } }), /ASSERTION_FAILED/);
  }
  assert.equal(assertApiResponse({ status: 200, json: { data: { items: spec.rows } } }, c.actions[1]).row_count, 1);
  c.actions[1].expect.records.rows = [];
  assert.match(verificationIssues(c).join(), /KNOWN_NONEMPTY_RECORDS_REQUIRED/);
  c.metadata.verification.bindings[0].kind = 'empty';
  assert.deepEqual(verificationIssues(c), []);
});

test('runtime proof must contain all actual assertions, same versions, live mode and final cleanup', t => {
  const { c, attempt } = fixture(t);
  assert.equal(assessCase(c, attempt()).status, 'passed');
  assert.equal(assessCaseRaw(c, attempt()).status, 'partial');
  const missing = attempt(); missing.actual.action_results = [];
  assert.equal(assessCase(c, missing).status, 'partial');
  const stale = attempt(); stale.actual.action_results[1].action_revision = 'old';
  assert.equal(assessCase(c, stale).status, 'partial');
  assert.equal(assessCase(c, attempt(), { sourceVerified: false }).status, 'partial');
  assert.equal(assessCase(c, { ...attempt(), evidence_mode: 'frontend-mock' }).status, 'partial');
  assert.equal(assessCase(c, attempt(), { run: { status: 'completed', data_fixtures: { status: 'error' } } }).status, 'partial');
  assert.equal(assessCase(c, attempt(), { run: { status: 'interrupted' } }).status, 'partial');
  const raw = attempt(); c.actions[1].records[0].Amount = 200;
  assert.equal(assessCase(c, raw).status, 'partial');
});

test('fixture expectations read an isolated snapshot rather than mutable response results', () => {
  const { runtimeValues, resolveTemplates } = require('../tools/playwright-runner');
  const values = runtimeValues({ fixtures: { record: { rows: [{ id: 7, amount: 2 }] } } });
  values.fixtures.record.rows[0].id = 99;
  values.fixtures.record.rows[0].amount = 200;
  assert.equal(resolveTemplates('${FIXTURE:fixtures.record.rows.0.id}', values), 7);
  assert.equal(resolveTemplates('id=${FIXTURE:fixtures.record.rows.0.id}', values), 'id=7');
  assert.equal(resolveTemplates('${RESULT:fixtures.record.rows.0.id}', values), 99);
  const copy = resolveTemplates('${FIXTURE:fixtures.record.rows.0}', values); copy.id = 888;
  assert.equal(resolveTemplates('${FIXTURE:fixtures.record.rows.0.id}', values), 7);
  assert.throws(() => resolveTemplates('${FIXTURE:missing}', values), /FIXTURE_VALUE_NOT_FOUND/);
});

test('planned coverage differs from actual coverage and unexecuted linked cases or flows cannot complete module rules', t => {
  const { c, contract, attempt } = fixture(t);
  const source = { metadata: { requirement_contract: contract }, cases: [c] };
  const run = { run_id: 'R', status: 'completed', results: { [c.case_id]: { attempts: [attempt()] } } };
  const report = assessRun(source, [c], run);
  assert.equal(report.rule_coverage.planned, 1);
  assert.equal(report.rule_coverage.verified, 1);
  assert.equal(report.rule_coverage.total, 2);
  const extra = { ...c, case_id: 'UNEXECUTED' }; source.cases.push(extra);
  assert.equal(assessRun(source, [c], run).rule_coverage.verified, 0);
  source.cases.pop(); c.metadata.case_layer = 'flow';
  assert.equal(assessRun(source, [c], run).rule_coverage.verified, 0);
});

test('partial rule bindings remain partial and Allure cannot promote them using an authored passed label', t => {
  const { c, attempt } = fixture(t);
  c.metadata.rule_ids.push('EMPTY');
  assert.match(verificationIssues(c).join(), /UNBOUND_CASE_RULES/);
  c.metadata.verification.allow_partial = true; c.metadata.verification.limitations = ['EMPTY缺少本次独立断言'];
  assert.deepEqual(verificationIssues(c), []);
  const actual = attempt();
  assert.equal(assessCase(c, actual).status, 'partial');
  const allure = resultModel({ testCase: c, attempt: actual, sourceVerified: true, assessment: { status: 'passed' } });
  assert.equal(allure.status, 'broken');
  assert.match(allure.statusDetails.message, /PARTIAL_VERIFICATION/);
});

test('standard generator preserves only catalog rules, records source gaps and does not inherit a historical business pass', t => {
  const f = fixture(t), input = path.join(f.dir, 'input.json'), output = path.join(f.dir, 'output.json'), catalogFile = path.join(f.dir, 'rules.json'), project = path.join(f.dir, 'project.json');
  writeDocument(catalogFile, f.catalog);
  writeDocument(project, { systems: { demo: { classifier: { explicit: ['demo'] } } }, intelligence: { generation_mode: 'business-knowledge-plan' } });
  writeDocument(input, { title: 'demo', metadata: { target_system: 'demo', rule_catalog: catalogFile, generate_from_rule_catalog: true } });
  generateCaseSource(input, output, { projectConfig: project });
  const generated = readDocument(output);
  assert.equal(generated.cases.length, 2);
  assert.equal(generated.metadata.requirement_contract.inventory_complete, true);
  assert.equal(generated.cases[0].metadata.verification.level, 'business');
  assert.match(executableIssues(generated.cases[0]).join(), /BUSINESS_BINDINGS_REQUIRED/);
  const normalized = parseJsonSource(generated, output)[0];
  assert.equal(normalized.metadata.requirement_contract.revision, generated.metadata.requirement_contract.revision);
  writeDocument(catalogFile, { ...f.catalog, complete: false });
  assert.match(contractIssues(normalized.metadata.requirement_contract).join(), /RULE_SOURCE_CHANGED/);
});

async function runCase(t, c, contract) {
  const key = randomUUID(), file = path.join(ROOT, '.test-workbench', 'contract-tests', key, 'cases.json');
  writeDocument(file, { metadata: { requirement_contract: contract }, cases: [c] });
  const task = createTestTask({ schema_version: 1, test_task_id: `CONTRACT-${key}`, title: '独立规则验证本地测试', status: 'planned',
    case_source: { kind: 'file', ref: path.relative(ROOT, file), revision: `sha256:${sha256File(file)}` }, selection: { mode: 'all' }, environment_ref: 'test-210',
    actors: { primary: { account_profile: 'anonymous' } }, execution_policy: { allowed: [], forbidden: [] }, data_refs: [] });
  const created = createRun({ taskFile: task.file });
  let output, code;
  try { output = await promisify(execFile)(process.execPath, [path.join(ROOT, 'tools/playwright-cli.js'), '--run', created.file], { windowsHide: true }); code = 0; }
  catch (error) { output = error; code = error.code; }
  return { code, output, run: readDocument(created.file), file: created.file };
}

test('real Chromium and standard CLI verify independent records and reject wrong value or empty positive results', async t => {
  const f = fixture(t);
  for (const [html, expected] of [['<tr><td>a</td><td>2</td></tr>', 0], ['<tr><td>a</td><td>99</td></tr>', 1], ['', 1]]) {
    f.c.actions[0].url = `data:text/html,<table><thead><tr><th>ID</th><th>Amount</th></tr></thead><tbody>${html}</tbody></table>`;
    const result = await runCase(t, f.c, f.contract);
    assert.equal(result.code, expected, result.output.stderr);
    const business = result.run.summary.business_verification;
    assert.equal(business.cases[f.c.case_id].status, expected ? 'failed' : 'passed');
    assert.equal(business.rule_coverage.verified, expected ? 0 : 1);
    assert.ok(fs.existsSync(path.join(path.dirname(result.file), 'verification.json')));
  }
});

test('invalid business bindings are rejected before browser attempts; legacy PASS stays unassessed', async t => {
  const f = fixture(t); f.c.metadata.verification.bindings[0].assertion_indices = [0];
  const result = await runCase(t, f.c, f.contract);
  assert.equal(result.code, 1);
  assert.deepEqual(result.run.results, {});
  assert.match(result.output.stderr, /BUSINESS_ASSERTION_INDICES_REQUIRED/);
  delete f.c.metadata.requirement_contract; delete f.c.metadata.verification;
  assert.equal(assessCase(f.c, f.attempt()).status, 'not-evaluated');
});

test('standard CLI supports API-only rule verification with independent record evidence', async t => {
  const f = fixture(t), http = require('node:http');
  const server = http.createServer((_request, response) => {
    response.setHeader('Content-Type', 'application/json'); response.end(JSON.stringify({ items: [{ ID: 'a', Amount: 2 }] }));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  f.c.actions = [{ action: 'api-request', url: `http://127.0.0.1:${server.address().port}/records`,
    expect: { status: 200, records: { path: 'items', keyColumns: ['ID'], rows: [{ ID: 'a', Amount: 2 }] } } }];
  f.c.metadata.verification.bindings[0].assertion_indices = [0];
  const result = await runCase(t, f.c, f.contract);
  assert.equal(result.code, 0, result.output.stderr);
  assert.equal(result.run.summary.business_verification.cases[f.c.case_id].status, 'passed');
  const recorded = result.run.results[f.c.case_id].attempts[0].actual.action_results[0];
  assert.equal(recorded.status, 200);
  assert.equal(recorded.comparisons.length, 2);
});

test('deferred requirement keeps passing presentation partial', t=>{
  const {c,attempt}=fixture(t);
  c.metadata.first_generation_review={deferred_checks:[{origin:'requirement',id:'media',expected:'媒体生效',reason:'缺少终态'}]};
  const result=assessCase(c,attempt());
  assert.equal(result.status,'partial');
  assert.equal(result.rules[0].status,'unverified');
  c.metadata.first_generation_review.deferred_checks[0].origin='supplementary';
  assert.equal(assessCase(c,attempt()).status,'passed');
});
