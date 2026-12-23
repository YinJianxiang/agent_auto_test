'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { sha256File, writeDocument, readDocument } = require('../tools/common');
const { scaffoldUnderstanding, inspectUnderstanding, ruleRevision } = require('../tools/requirement-understanding');
const { compileRequirementContract } = require('../tools/requirement-contract');
const { generateCaseSource } = require('../tools/case-generator');
const { bindRequirementCases } = require('../tools/requirement-case-binding');
const { analyzeRequirement } = require('../tools/requirement-analysis');

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'understanding-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'requirement.md');
  fs.writeFileSync(file, '项目页选择启用时，仅返回启用和启用中的项目。\n');
  const scope = { systems: ['demo'], business_lines: ['paid'], pages: ['项目'], roles: [] };
  const rule = { id: 'STATUS', module: '项目状态', origin: 'explicit', scope, preconditions: [], inputs: ['启用'], expected: '仅返回启用、启用中的项目',
    evidence_refs: [{ file, sha256: sha256File(file), line: 1, quote: '项目页选择启用时，仅返回启用和启用中的项目。' }], uncertainties: [] };
  rule.review = { status: 'confirmed', reviewer: 'agent', reason: '原文范围和预期明确，无需重复请求用户确认', definition_revision: ruleRevision(rule) };
  const catalog = { understanding_version: 1, complete: false, scope: '项目页', documents: [{ file, sha256: sha256File(file) }], rules: [rule], open_questions: [], review_items: [] };
  const catalogFile = path.join(dir, 'rules.json'), project = path.join(dir, 'project.json'), input = path.join(dir, 'input.json'), output = path.join(dir, 'cases.json');
  writeDocument(project, { systems: { demo: { classifier: { explicit: ['demo'] } } }, intelligence: { generation_mode: 'generic-harness-coverage-aware' } });
  function generate() {
    writeDocument(catalogFile, catalog);
    writeDocument(input, { title: 'demo', metadata: { target_system: 'demo', rule_catalog: catalogFile, generate_from_rule_catalog: true } });
    generateCaseSource(input, output, { projectConfig: project });
    const result=readDocument(output);
    for(const c of result.cases) {
      require('./helpers/first-generation-review')(c);
      c.test_design={version:1,prerequisites:[],review:{reviewer:'fixture',reason:'Synthetic gate fixture only'},steps:[{
        step_id:'HEADING',purpose:'Inspect the synthetic heading',requires:[],input:null,
        operation:{target:'Synthetic heading',description:'Open fixture and inspect heading',allowed_actions:['goto','click','expect-text']},
        completion:'Heading rendered in fixture',expected:c.expected,rule_ids:c.metadata.rule_ids,verification:'Compare literal heading to fixture expectation',evidence:['screenshot'],on_precondition_failure:'stop'}]};
      c.metadata.design_revision=require('../tools/requirement-understanding').caseDesignRevision(c);
    }
    if(result.cases[0].metadata.design_status==='reviewed')require('./helpers/generation-review')(result);
    writeDocument(output,result);return result;
  }
  function plan() {
    const c = readDocument(output).cases[0];
    const result = { case_source_revision: 'sha256:' + sha256File(output), cases: [{ case_id: c.case_id, scope,
      review: { reviewer: 'agent', reason: '动作定位项目页，断言对应项目状态规则' },
      actions: [{ action: 'goto', url: 'data:text/html,<h1>项目</h1>' }, { action: 'expect-text', selector: 'h1', text: '项目' }],
      step_bindings:[{step_id:'HEADING',target:'Synthetic heading',action_indices:[0,1],assertion_indices:[1],review:{reviewer:'fixture',reason:'Fixture heading mapping'}}],
      verification: { level: 'business', bindings: [{ rule_id: 'STATUS', kind: 'presentation', assertion_indices: [1], review: { reviewer: 'agent', reason: '仅用于测试绑定门禁，不声称项目集合验证已通过' }, oracle: { kind: 'requirement', rule_ids: ['STATUS'], description: '门禁测试中的静态预期' } }] } }] };
    return result;
  }
  return { dir, file, rule, scope, catalog, catalogFile, project, input, output, generate, plan };
}

test('keyword analysis explicitly remains candidate-only with no confirmed semantic rules', () => {
  const result = analyzeRequirement({ title: 'demo', content: '必须在项目页展示数据。' });
  assert.equal(result.understanding.status, 'NEEDS_ANALYST');
  assert.deepEqual(result.understanding.confirmed_rules, []); assert.match(result.result.summary, /候选/);
});

test('scaffold preserves complete sources and review backlog instead of guessing rules', t => {
  const f = fixture(t), evidence = path.join(f.dir, 'evidence.json'), output = path.join(f.dir, 'draft.json');
  writeDocument(evidence, { operation: 'requirement_document_fetch', status: 'READY_FOR_CODEX', requirement_documents: [{ id: 'd1', status: 'FETCHED', content: '没有关键词的数量关系也必须审阅', meta: {} }], review_items: [{ kind: 'image' }] });
  assert.equal(scaffoldUnderstanding(evidence, output).status, 'NEEDS_ANALYST');
  const draft = readDocument(output); assert.equal(draft.rules.length, 0); assert.equal(draft.review_items[0].status, 'pending');
  assert.equal(fs.readFileSync(draft.documents[0].file, 'utf8'), '没有关键词的数量关系也必须审阅');
  assert.equal(inspectUnderstanding(draft).report.status, 'NEEDS_REVIEW');
  assert.throws(() => scaffoldUnderstanding(evidence, output), /OUTPUT_EXISTS/);
});

test('explicit reviewed rule is eligible without extra user approval, while full inventory remains incomplete', t => {
  const f = fixture(t), { report, contract } = inspectUnderstanding(f.catalog);
  assert.equal(contract.rules[0].status, 'confirmed'); assert.equal(report.status, 'RULES_REVIEWED');
  assert.equal(report.inventory_complete, false); assert.ok(report.pending_dimensions.includes('permissions'));
});

test('unconfirmed extension stays a blocked test direction and has no bound actions', t => {
  const f = fixture(t); f.rule.origin = 'extension'; f.rule.scope.pages = ['广告'];
  f.rule.review.definition_revision = ruleRevision(f.rule);
  const source = f.generate(), c = source.cases[0];
  assert.equal(c.metadata.design_status, 'needs-confirmation'); assert.equal(c.metadata.binding_status, 'blocked');
  assert.match(c.title, /待确认测试方向/); assert.deepEqual(c.actions, []);
  assert.ok(c.metadata.requirement_contract.rules[0].issues.includes('BUSINESS_CONFIRMATION_EVIDENCE_REQUIRED'));
});

test('missing page scope produces an unbound testing direction rather than inventing a page', t => {
  const f = fixture(t); delete f.rule.scope; f.rule.review.definition_revision = ruleRevision(f.rule);
  const c = f.generate().cases[0]; assert.equal(c.metadata.design_status, 'needs-confirmation');
  assert.equal(c.metadata.requirement_scope, undefined); assert.deepEqual(c.actions, []);
});

test('extension requires traceable confirmation rather than an approval flag alone', t => {
  const f = fixture(t), confirm = path.join(f.dir, 'confirmation.md'); f.rule.origin = 'extension';
  f.rule.review.definition_revision = ruleRevision(f.rule);
  assert.equal(compileRequirementContract(f.catalog).rules[0].status, 'needs-review');
  fs.writeFileSync(confirm, '用户明确确认广告页也纳入状态筛选验收。');
  f.rule.review.confirmation_refs = [{ file: confirm, line: 1, quote: '用户明确确认广告页也纳入状态筛选验收。', sha256: sha256File(confirm) }];
  assert.equal(compileRequirementContract(f.catalog).rules[0].status, 'confirmed');
});

test('rule changes invalidate its review and source changes cannot silently acquire a new approval', t => {
  const f = fixture(t); f.rule.expected = '所有广告';
  assert.ok(compileRequirementContract(f.catalog).rules[0].issues.includes('RULE_DEFINITION_REVIEW_STALE'));
  f.rule.review.definition_revision = ruleRevision(f.rule); fs.appendFileSync(f.file, '另一条规则');
  assert.match(compileRequirementContract(f.catalog).rules[0].issues.join(), /SOURCE_CHANGED/);
});

test('structured conflicts, unknown dependencies and unresolved questions block only affected rules', t => {
  const f = fixture(t); f.rule.decision = { key: 'status', when: 'on', value: ['启用'] };
  const other = structuredClone(f.rule); other.id = 'OTHER'; other.decision.value = ['暂停']; f.catalog.rules.push(other);
  for (const r of f.catalog.rules) r.review.definition_revision = ruleRevision(r);
  assert.match(compileRequirementContract(f.catalog).rules[0].issues.join(), /CONFLICTING_DECISION/);
  f.catalog.rules.pop(); delete f.rule.decision; f.rule.depends_on = ['missing']; f.rule.review.definition_revision = ruleRevision(f.rule);
  assert.match(compileRequirementContract(f.catalog).rules[0].issues.join(), /RULE_DEPENDENCY_MISSING/);
  f.catalog.open_questions = [{ id: 'Q1', rule_ids: ['OTHER'], status: 'open' }];
  assert.doesNotMatch(compileRequirementContract(f.catalog).rules[0].issues.join(), /UNRESOLVED_QUESTION/);
});

test('generated cases require a fresh first-generation review before binding', t => {
  const f = fixture(t); f.generate();
  const source = readDocument(f.output), c = source.cases[0];
  assert.equal(c.metadata.first_generation_review_required, true);
  assert.equal(c.metadata.first_generation_review_version, 2);
  delete c.metadata.first_generation_review;
  c.metadata.design_revision = require('../tools/requirement-understanding').caseDesignRevision(c);
  writeDocument(f.output, source);
  const binding = path.join(f.dir, 'quality-binding.json'); writeDocument(binding, f.plan());
  assert.throws(() => bindRequirementCases(f.output, binding, path.join(f.dir, 'quality-bound.json')), /FIRST_GENERATION_REVIEW_REQUIRED/);
  assert.equal(fs.existsSync(path.join(f.dir, 'quality-bound.json')), false);
});

test('direct bind rejects summary alone even if a cached audit says ready',t=>{
  const f=fixture(t),source=f.generate();
  source.metadata.generation_review={version:2,summary:'OK'};
  source.metadata.generation_review_audit={ready:true,status:'references-checked'};
  writeDocument(f.output,source);
  const binding=path.join(f.dir,'binding.json');writeDocument(binding,f.plan());
  const prior=process.env.HARNESS_PROJECT_CONFIG;process.env.HARNESS_PROJECT_CONFIG=f.project;
  try {assert.throws(()=>bindRequirementCases(f.output,binding,path.join(f.dir,'bound.json')),/GENERATION_REVIEW_REQUIRED/);}
  finally {if(prior===undefined) delete process.env.HARNESS_PROJECT_CONFIG; else process.env.HARNESS_PROJECT_CONFIG=prior;}
});

test('actual generator and binding command accept reviewed source-backed cases', t => {
  const f = fixture(t), source = f.generate(), bindingFile = path.join(f.dir, 'bindings.json'), bound = path.join(f.dir, 'bound.json');
  assert.deepEqual(source.cases[0].metadata.requirement_scope.pages, ['项目']);
  writeDocument(bindingFile, f.plan());
  const prior = process.env.HARNESS_PROJECT_CONFIG; process.env.HARNESS_PROJECT_CONFIG = f.project;
  try { assert.equal(bindRequirementCases(f.output, bindingFile, bound).status, 'BOUND_NOT_EXECUTED'); }
  finally { if (prior === undefined) delete process.env.HARNESS_PROJECT_CONFIG; else process.env.HARNESS_PROJECT_CONFIG = prior; }
  assert.equal(readDocument(bound).cases[0].metadata.binding_status, 'bound');
});

test('portable project profile generates independent layers and audits generic mode without business keywords', t => {
  const f = fixture(t); f.generate();
  const profile = path.join(f.dir, 'profile.json');
  writeDocument(profile, { version: 1, scenario_matrix: { version: 1, inventory_complete: true,
    dimensions: { variant: ['a'] }, rows: [{ id: 'a', values: { variant: 'a' }, status: 'applicable', reason: 'Fixture reviewed scope', layers: ['module', 'flow'] }] },
    rule_scenarios: [{ id: 'page', title: 'Page status', rule_ids: ['STATUS'], matrix_row_id: 'a', layer: 'module' },
      { id: 'flow', title: 'Flow status', rule_ids: ['STATUS'], matrix_row_id: 'a', layer: 'flow' }] });
  const source = readDocument(f.input); source.metadata.test_design_profile = 'profile.json'; writeDocument(f.input, source);
  generateCaseSource(f.input, f.output, { projectConfig: f.project });
  const result = readDocument(f.output);
  assert.equal(result.cases.length, 2);
  assert.equal(result.metadata.test_design_profile_revision, 'sha256:' + sha256File(profile));
  assert.equal(result.metadata.requirement_rule_coverage.scenario_matrix.status, 'mapped');
  assert.deepEqual(result.requirement_rules[0].case_ids, ['RULE-PAGE', 'RULE-FLOW']);
  assert.ok(result.cases.every(item => !item.actions.length && item.test_design.steps.length === 0));
  source.metadata.scenario_matrix = {}; writeDocument(f.input, source);
  assert.throws(() => generateCaseSource(f.input, path.join(f.dir, 'rejected.json'), { projectConfig: f.project }), /TEST_DESIGN_PROFILE_CONFLICT/);
  assert.equal(fs.existsSync(path.join(f.dir, 'rejected.json')), false);
});

test('HTTP requirement binding requires observed navigation and shifts rule indices automatically', t => {
  const f = fixture(t); f.generate();
  const plan = f.plan(), entry = plan.cases[0];
  const binding = path.join(f.dir, 'http-binding.json'), bound = path.join(f.dir, 'http-bound.json');
  entry.actions[0].url = 'https://example.test/';
  writeDocument(binding, plan);
  assert.throws(() => bindRequirementCases(f.output, binding, bound), /VERIFIED_NAVIGATION_REQUIRED/);
  const navActions = [{ action: 'goto', url: 'https://example.test/' }, { action: 'click', selector: '#menu' }];
  const checks = [{ id: 'route', kind: 'route', expected: '/' }, { id: 'identity', kind: 'visible', selector: '#page' }];
  const dom = path.join(f.dir, 'dom.json'), observation = path.join(f.dir, 'observation.json');
  writeDocument(dom, { page: 'observed test fixture' });
  writeDocument(observation, { actions: navActions, checks, evidence: [{ file: dom, sha256: sha256File(dom) }], review: { reviewer: 'fixture', reason: 'synthetic binding test only' } });
  entry.navigation = { actions: navActions, page_ready: { checks }, observation: { file: observation, sha256: sha256File(observation) } };
  entry.actions.shift(); entry.verification.bindings[0].assertion_indices = [0];
  entry.step_bindings[0].navigation_indices=[0,1];entry.step_bindings[0].action_indices=[0];entry.step_bindings[0].assertion_indices=[0];
  writeDocument(binding, plan);
  const prior = process.env.HARNESS_PROJECT_CONFIG; process.env.HARNESS_PROJECT_CONFIG = f.project;
  try { bindRequirementCases(f.output, binding, bound); }
  finally { if (prior === undefined) delete process.env.HARNESS_PROJECT_CONFIG; else process.env.HARNESS_PROJECT_CONFIG = prior; }
  const c = readDocument(bound).cases[0];
  assert.equal(c.actions[2].phase, 'business');
  assert.deepEqual(c.metadata.verification.bindings[0].assertion_indices, [2]);
});

test('project rule cannot be bound to advertisement scope, even with valid assertion actions', t => {
  const f = fixture(t); f.generate(); const plan = f.plan(); plan.cases[0].scope = { ...f.scope, pages: ['广告'] };
  const bindingFile = path.join(f.dir, 'bindings.json'), bound = path.join(f.dir, 'bound.json'); writeDocument(bindingFile, plan);
  assert.throws(() => bindRequirementCases(f.output, bindingFile, bound), /BINDING_SCOPE_OUTSIDE/); assert.equal(fs.existsSync(bound), false);
});

test('binding rejects pending designs, stale source revisions and edited expectations without producing an output', t => {
  const f = fixture(t); f.generate(); const plan = f.plan(), bindingFile = path.join(f.dir, 'bindings.json'), bound = path.join(f.dir, 'bound.json');
  plan.case_source_revision = 'sha256:old'; writeDocument(bindingFile, plan);
  assert.throws(() => bindRequirementCases(f.output, bindingFile, bound), /BINDING_CASE_SOURCE_STALE/);
  const source = readDocument(f.output); source.cases[0].expected = '新增未定义预期'; writeDocument(f.output, source);
  plan.case_source_revision = 'sha256:' + sha256File(f.output); writeDocument(bindingFile, plan);
  assert.throws(() => bindRequirementCases(f.output, bindingFile, bound), /CASE_DESIGN_REVIEW_REQUIRED/);
  assert.equal(fs.existsSync(bound), false);
});

test('rule version comparison lists affected historical cases without inheriting approval', t => {
  const f = fixture(t), previous = structuredClone(f.catalog); previous.rules[0].case_ids = ['OLD-STATUS'];
  f.rule.scope.pages = ['其他页'];
  const { report } = inspectUnderstanding(f.catalog, { previous });
  assert.equal(report.changes[0].status, 'changed'); assert.deepEqual(report.changes[0].affected_case_ids, ['OLD-STATUS']);
  assert.equal(report.rules[0].status, 'needs-review');
});

test('pending cases and stale reviewed catalogs cannot bind even after a blanket execute request', t => {
  const f = fixture(t); f.rule.origin = 'extension'; f.rule.review.definition_revision = ruleRevision(f.rule); f.generate();
  const binding = path.join(f.dir, 'binding.json'), bound = path.join(f.dir, 'bound.json'); writeDocument(binding, f.plan());
  assert.throws(() => bindRequirementCases(f.output, binding, bound), /CASE_DESIGN_REVIEW_REQUIRED/);
  f.rule.origin = 'explicit'; f.rule.review.definition_revision = ruleRevision(f.rule); f.generate(); writeDocument(binding, f.plan());
  fs.appendFileSync(f.catalogFile, '\n');
  assert.throws(() => bindRequirementCases(f.output, binding, bound), /BINDING_RULE_SOURCE_STALE/);
  assert.equal(fs.existsSync(bound), false);
});

test('unreviewed dependent rules and incomplete source prevent formal binding readiness', t => {
  const f = fixture(t), other = structuredClone(f.rule); other.id = 'OTHER'; other.origin = 'inferred'; other.review.definition_revision = ruleRevision(other);
  f.catalog.rules.push(other); f.rule.depends_on = ['OTHER']; f.rule.review.definition_revision = ruleRevision(f.rule);
  assert.match(compileRequirementContract(f.catalog).rules[0].issues.join(), /DEPENDENCY_NOT_REVIEWED/);
  f.catalog.documents[0].truncated = true;
  assert.match(compileRequirementContract(f.catalog).rules[0].issues.join(), /INCOMPLETE_RULE_SOURCE/);
});
