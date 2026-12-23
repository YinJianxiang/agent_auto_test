'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const api = require('../tools/first-generation-quality');

function fixture() {
  const c = { case_id: 'EXTRACT', title: '提取结果列表删除', steps: ['提取有效书籍', '删除本次第三本，核对另两本保留'],
    expected: '删除目标不在列表，另两本保留', metadata: { first_generation_review_required: true } };
  c.metadata.first_generation_review = { version: 1, reviewer: 'test', objective: '验证未保存列表中的删除行为',
    cohesion_reason: '删除依赖本次提取，两步属于同一验证目标', case_revision: api.definition(c),
    resources: [{ id: 'books', status: 'ready', preparation: '取得三个已知有效书籍ID及名称', recovery: '取消表单，重开核对原名单' }],
    checks: [{ id: 'extract', step_indices: [0], expected: '三本ID与名称出现在提取结果', origin: 'requirement', basis: '需求：匹配成功书籍显示列表', requires: ['books'], depends_on: [] },
      { id: 'delete', step_indices: [1], expected: '删除第三本，其余两本保留', origin: 'requirement', basis: '需求：列表支持删除', requires: ['books'], depends_on: ['extract'], dependency_reason: '必须先取得待删除的提取结果' }] };
  return c;
}

test('cohesive extract/delete flow stays one case and needs no persistence resources', () => {
  assert.deepEqual(api.qualityIssues(fixture()), []);
  assert.equal(api.audit([fixture()]).status, 'references-checked');
});
test('missing or stale first-generation review cannot become design ready', () => {
  const c = fixture(); delete c.metadata.first_generation_review;
  assert.deepEqual(api.qualityIssues(c), ['FIRST_GENERATION_REVIEW_REQUIRED']);
  assert.ok(require('../tools/test-design').designIssues(c).includes('FIRST_GENERATION_REVIEW_REQUIRED'));
  const revised = fixture(); revised.steps[1] = '保存完整名单并重开';
  assert.ok(api.qualityIssues(revised).includes('FIRST_GENERATION_REVIEW_STALE'));
});
test('a missing offline sample must not block an unrelated valid-book check', () => {
  const c = fixture(), q = c.metadata.first_generation_review;
  q.resources.push({ id: 'offline', status: 'pending', preparation: '获取真实下架来源', recovery: '取消不保存' });
  q.checks[1].requires.push('offline');
  assert.ok(api.qualityIssues(c).includes('FIRST_GENERATION_PARTIAL_RESOURCE_BLOCK:offline'));
  // A genuinely dependent end-to-end case may have a shared pending resource;
  // readiness still checks its actual resource preparation separately.
  q.checks[0].requires.push('offline');
  assert.deepEqual(api.qualityIssues(c), []);
});
test('unmapped steps, invented resources and forward/cyclic dependencies are rejected', () => {
  const c = fixture(), q = c.metadata.first_generation_review;
  q.checks[0].requires.push('unknown'); q.checks[0].depends_on = ['delete'];
  q.checks[1].step_indices = [999];
  const issues = api.qualityIssues(c).join();
  assert.match(issues, /RESOURCE_REFERENCE_INVALID/); assert.match(issues, /DEPENDENCY_INVALID/);
  assert.match(issues, /EXPECTATION_REQUIRED/); assert.match(issues, /UNREVIEWED_STEPS/);
});
test('legacy cases stay compatible, pending directions are not invented into formal checks', () => {
  assert.deepEqual(api.qualityIssues({ metadata: {} }), []);
  assert.equal(api.audit([{ case_id: 'LEGACY', metadata: {} }]).status, 'not-recorded');
  assert.deepEqual(api.audit([{ metadata: { design_status: 'needs-confirmation', first_generation_review_required: true } }]).cases, []);
});

test('changing quality review invalidates design proof without changing case count or steps', () => {
  const c = fixture(), before = structuredClone(c.steps);
  const revision = require('../tools/requirement-understanding').caseDesignRevision(c);
  c.metadata.first_generation_review.checks[1].basis = 'Different reviewed basis';
  assert.notEqual(require('../tools/requirement-understanding').caseDesignRevision(c), revision);
  assert.deepEqual(c.steps, before);
});

test('malformed review entries are findings rather than generator crashes', () => {
  const c = fixture(); c.metadata.first_generation_review.resources = [null];
  c.metadata.first_generation_review.checks = [null, { id: 'incomplete' }];
  assert.equal(api.audit([c]).status, 'gaps-found');
});

function preciseFixture() {
  const c = fixture(), q = c.metadata.first_generation_review;
  c.metadata.first_generation_review_version = 2; q.version = 2;
  q.scenario = { business_line: '客户端付费小说', content_type: '书籍', entry: '自动书单/提取', object: '本次提取结果列表' };
  q.knowledge_application = ['business', 'method'].map(kind => ({ kind, file: __filename,
    sha256: require('crypto').createHash('sha256').update(require('fs').readFileSync(__filename)).digest('hex'),
    locator: 'synthetic fixture', line: 1, quote: "'use strict';", decision: 'adopt', reason: 'Synthetic test', application: 'Use valid IDs and preserve other rows', step_indices: [0, 1] }));
  for (const check of q.checks) {
    check.gates_acceptance = true;
    check.sources = [{ ref: 'requirement.json', locator: '提取列表/删除', quote: check.basis }];
    check.operation_path = { kind: 'page', evidence: 'observed-page.json', action: c.steps[check.step_indices[0]], observable_result: check.expected };
  }
  return c;
}

test('new generation requires v2 while historical v1 remains readable', () => {
  const c = fixture(); c.metadata.first_generation_review_version = 2;
  assert.ok(api.qualityIssues(c).includes('FIRST_GENERATION_V2_REQUIRED'));
  assert.deepEqual(api.qualityIssues(fixture()), []);
  assert.deepEqual(api.qualityIssues(preciseFixture()), []);
});

test('an unsupported clear operation cannot be ready without source and observed path', () => {
  const c = preciseFixture(), q = c.metadata.first_generation_review;
  q.checks[1].expected = '空值保存被拦截';
  delete q.checks[1].sources; delete q.checks[1].operation_path;
  delete q.scenario.object;
  const issues = require('../tools/test-design').designIssues(c);
  assert.ok(issues.includes('FIRST_GENERATION_SOURCE_REQUIRED:delete'));
  assert.ok(issues.includes('FIRST_GENERATION_OPERATION_PATH_REQUIRED:delete'));
  assert.ok(issues.includes('FIRST_GENERATION_SCENARIO_REQUIRED'));
});

test('supplementary exploration requires a reason and cannot gate requirement checks', () => {
  const c = preciseFixture(), q = c.metadata.first_generation_review;
  q.checks[0].origin = 'supplementary';
  assert.ok(api.qualityIssues(c).includes('FIRST_GENERATION_SUPPLEMENTARY_SCOPE_INVALID:extract'));
  q.checks[0].gates_acceptance = false; q.checks[0].selection_reason = '独立补充观察';
  assert.ok(api.qualityIssues(c).includes('FIRST_GENERATION_SUPPLEMENTARY_DEPENDENCY:delete'));
  q.checks[1].depends_on = [];
  assert.deepEqual(api.qualityIssues(c), []);
  assert.equal(c.steps.length, 2);
});

test('reading a knowledge index without applying business knowledge and design methods is insufficient', () => {
  const c = preciseFixture(), q = c.metadata.first_generation_review;
  delete q.knowledge_application;
  assert.ok(api.qualityIssues(c).includes('FIRST_GENERATION_KNOWLEDGE_REVIEW_REQUIRED:business'));
  assert.ok(api.qualityIssues(c).includes('FIRST_GENERATION_KNOWLEDGE_REVIEW_REQUIRED:method'));
  q.knowledge_application = [{ kind: 'method', file: __filename, sha256: 'a'.repeat(64), locator: 'selection', line: 1, quote: "'use strict';", reason: 'Applicable', decision: 'adopt' }];
  assert.ok(api.qualityIssues(c).includes('FIRST_GENERATION_KNOWLEDGE_APPLICATION_REQUIRED:method'));
});

test('irrelevant knowledge can be excluded with traceable scope reasons', () => {
  const c = preciseFixture(), k = c.metadata.first_generation_review.knowledge_application[0];
  k.decision = 'not-applicable'; k.reason = 'Reviewed topic concerns a different business line'; delete k.application; k.step_indices = [];
  assert.deepEqual(api.qualityIssues(c), []);
  k.step_indices = [0];
  assert.ok(api.qualityIssues(c).includes('FIRST_GENERATION_KNOWLEDGE_EXCLUSION_INVALID:business'));
});

test('deferred checks need a reason and cannot also run as an active check',()=>{
  const c=fixture(), q=c.metadata.first_generation_review;
  q.deferred_checks=[{id:'delete',origin:'requirement',expected:'保留其他书籍',reason:'缺少样本'}];
  assert.ok(api.qualityIssues(c).includes('DEFERRED_CHECK_INVALID'));
  q.deferred_checks[0].id='future';
  assert.deepEqual(api.qualityIssues(c),[]);
  delete q.deferred_checks[0].reason;
  assert.ok(api.qualityIssues(c).includes('DEFERRED_CHECK_INVALID'));
});
