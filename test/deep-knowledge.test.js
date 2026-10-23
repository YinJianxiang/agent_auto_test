'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { loadDeepKnowledge } = require('../tools/deep-knowledge');
const { buildBusinessCasePlan } = require('../tools/business-case-planner');
const { generateCaseSource } = require('../tools/case-generator');
const { executableIssues } = require('../tools/case-source');
const { writeDocument, readDocument } = require('../tools/common');

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'deep-knowledge-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.writeFileSync(path.join(dir, 'index.md'), '# 综合索引\n## 流程\n任务触发后需要核对最终状态。\n');
  fs.writeFileSync(path.join(dir, 'job.md'), '# 任务\n## 风险\n任务运行中再次触发可能被忽略，不能当作成功。\n');
  fs.writeFileSync(path.join(dir, 'api.md'), '# API\n## 验证\n重试应核对下游结果。\n');
  const registry = path.join(dir, 'registry.json');
  writeDocument(registry, { project: 'demo', entry: 'index.md', loadPolicy: { maxPrimaryModules: 1 }, modules: [
    { id: 'job', skill: 'job.md', source: '.', sourceSha: 'expected', keywords: ['任务'], pathPatterns: ['job/'], dependencies: ['api'] },
    { id: 'api', skill: 'api.md', source: '.', sourceSha: 'expected', keywords: ['接口'], dependencies: ['job'] },
  ] });
  return { dir, registry };
}

test('reads actual selected prose, always includes index, resolves cyclic dependencies and warns on stale SHA', (t) => {
  const { registry } = fixture(t);
  const ctx = loadDeepKnowledge(registry, { text: '任务', changedFiles: ['job/Test.java'] }, { revision: () => 'new' });
  assert.deepEqual(ctx.documents.map((d) => d.id), ['entry', 'job', 'api']);
  assert.ok(ctx.documents[1].content.includes('不能当作成功'));
  assert.equal(ctx.selected_modules[1].selection, 'dependency');
  assert.equal(ctx.warnings.length, 2);
  const unmatched = loadDeepKnowledge(registry, { text: '无关业务' });
  assert.equal(unmatched.documents.length, 1);
  assert.ok(unmatched.warnings[0].includes('NO_MODULE_MATCH'));
});

test('configured missing knowledge fails explicitly instead of silently generating without it', (t) => {
  const { registry, dir } = fixture(t);
  fs.unlinkSync(path.join(dir, 'job.md'));
  assert.throws(() => loadDeepKnowledge(registry, { text: '任务' }), /ENOENT/);
});

test('knowledge produces review points, not invented acceptance criteria; provenance points to exact prose', (t) => {
  const { registry } = fixture(t);
  const ctx = loadDeepKnowledge(registry, { text: '任务' }, { revision: () => 'expected' });
  const empty = buildBusinessCasePlan({ title: '任务重试' }, ctx, {}, 'demo');
  assert.equal(empty.cases.length, 0);
  assert.equal(empty.summary.status, 'needs-acceptance-criteria');
  assert.ok(empty.review_points.some((r) => r.evidence.excerpt.includes('不能当作成功')));
  const plan = buildBusinessCasePlan({ acceptanceCriteria: [{ id: 'R1', expected: '任务重复触发不得重复写入' }] }, ctx, {}, 'demo');
  const c = plan.cases[0];
  assert.equal(c.expected, '任务重复触发不得重复写入');
  assert.deepEqual(c.actions, []);
  const e = c.metadata.knowledge_evidence.find((r) => r.document_id === 'job');
  assert.equal(e.line, 3);
  assert.equal(e.role, 'background-not-acceptance');
  // Adding navigation or an approval flag cannot turn an unbound business claim into PASS.
  c.steps = ['执行任务']; c.actions = [{ action: 'goto', url: '/' }];
  c.metadata.require_system_classification = false;
  assert.ok(executableIssues(c).includes('business rule requires review and binding'));
  c.metadata.review_status = 'approved';
  c.metadata.assertion_bindings = [{ requirement_id: 'R1', action_index: 0 }];
  assert.ok(executableIssues(c).includes('business rule requires explicit assertion bindings'));
  c.actions = [{ action: 'goto', url: '/' }, { action: 'expect-text', selector: '#state', text: '已完成' }];
  c.metadata.assertion_bindings = [{ requirement_id: 'R1', action_index: 1 }];
  c.metadata.context_requirements = [{ id: 'correct-page', kind: 'route', expected: '/' }];
  c.metadata.preflight_action_count = 1;
  assert.deepEqual(executableIssues(c), []); // Structural binding only, not semantic proof.
});

test('generator uses configured business mode and writes real context with traceable drafts', (t) => {
  const { dir, registry } = fixture(t);
  const catalog = path.join(dir, 'catalog.json');
  writeDocument(catalog, { systems: { demo: { classifier: { explicit: ['demo'] } } },
    intelligence: { deep_knowledge_registry: registry, generation_mode: 'business-knowledge-plan' } });
  const input = path.join(dir, 'input.json'), output = path.join(dir, 'output.json');
  writeDocument(input, { title: 'demo任务', acceptanceCriteria: ['重复任务不重复写入'] });
  const result = generateCaseSource(input, output, { projectConfig: catalog });
  assert.ok(fs.existsSync(result.tableFile));
  assert.match(fs.readFileSync(result.tableFile,'utf8'),/用例展示表/);
  const generated = readDocument(output);
  assert.equal(result.mode, 'business-knowledge-plan');
  assert.equal(generated.cases.length, 1);
  assert.equal(generated.metadata.deep_knowledge.documents.length, 3);
  assert.ok(generated.metadata.business_plan.review_points.length > 0);
  assert.ok(!generated.cases.some((c) => /剧名|三个业务表格/.test(c.expected)));
  assert.throws(() => generateCaseSource(input, output, { projectConfig: catalog, mode: 'typo' }), /INVALID_GENERATION_MODE/);
});

test('market default generation does not load disconnected knowledge files', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'market-no-knowledge-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const input = path.join(dir, 'input.json'), output = path.join(dir, 'output.json');
  writeDocument(input, { title: '投放过程管理', acceptanceCriteria: [{ id: 'R1', expected: '筛选后仅显示匹配记录' }] });
  const result = generateCaseSource(input, output);
  const generated = readDocument(output);
  assert.equal(result.mode, 'business-knowledge-plan');
  assert.equal(generated.metadata.business_knowledge, null);
  assert.equal(generated.metadata.deep_knowledge, null);
  assert.deepEqual(generated.cases[0].metadata.knowledge_evidence, []);
  assert.equal(generated.cases.length, 1);
});

test('existing actions in a business plan do not bypass review; source steps and expectations are preserved', (t) => {
  const { registry } = fixture(t);
  const ctx = loadDeepKnowledge(registry, { text: '任务' });
  const source = { cases: [{ case_id: 'existing', title: '任务', steps: ['原操作'], expected: '原预期', actions: [{ action: 'expect-visible', selector: 'body' }] }] };
  const c = buildBusinessCasePlan(source, ctx, {}, 'demo').cases[0];
  assert.deepEqual(c.steps, ['原操作']);
  assert.equal(c.expected, '原预期');
  assert.equal(c.actions.length, 1);
  assert.ok(executableIssues(c).includes('business rule requires review and binding'));
  assert.ok(executableIssues(c).includes('business rule requires explicit assertion bindings'));
});
