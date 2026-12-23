'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path');
const { ROOT, writeDocument, readDocument, sha256File } = require('../tools/common');
const { auditGenerationReview } = require('../tools/generation-review');
const { generateCaseSource } = require('../tools/case-generator');

function fixture(t) {
  const base = path.join(ROOT, '.test-workbench/generation-review-tests');
  fs.mkdirSync(base, { recursive: true });
  const dir = fs.mkdtempSync(path.join(base, 'review-'));
  t.after(() => {
    const relative = path.relative(base, dir);
    if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) throw Error('UNSAFE_TEST_CLEANUP');
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const evidence = path.join(dir, 'requirement.md');
  fs.writeFileSync(evidence, 'An archive request produces an audit entry.\n');
  const ref = { file: evidence, sha256: sha256File(evidence), line: 1, quote: 'An archive request produces an audit entry.' };
  const cases = [{ case_id: 'ARCHIVE', steps: ['Submit an archive request and inspect its audit entry'], expected: 'An audit entry references the request', actions: [], metadata: { rule_ids: ['AUDIT'] } }];
  const source = { title: 'demo', requirement_rules: [{ id: 'AUDIT' }], metadata: { generation_review: {
    version: 1, reviewer: 'fixture', reason: 'Read the original requirement and the applicable method', limitations: [],
    combination_reason: 'One explicit request type; no additional dimensions specified',
    items: [{ id: 'request-result', description: 'Verify the resulting audit entry', source_refs: [ref], rule_ids: ['AUDIT'], case_ids: ['ARCHIVE'], status: 'covered', reason: 'The request and its resulting entry are checked together' }]
  } } };
  return { dir, evidence, source, cases, review: source.metadata.generation_review };
}

test('generic references work without predefined business dimensions; source changes are surfaced', t => {
  const f = fixture(t);
  assert.equal(auditGenerationReview(f.source, f.cases).status, 'references-checked');
  fs.appendFileSync(f.evidence, 'Changed requirement.\n');
  assert.ok(auditGenerationReview(f.source, f.cases).issues.some(x => x.code === 'ITEM_SOURCE_INVALID'));
});

test('knowledge adoption verifies real file content and catches stale or fabricated excerpts', t => {
  const f = fixture(t), c = f.cases[0];
  c.title = 'Archive request audit entry';
  require('./helpers/first-generation-review')(c);
  const file = path.join(f.dir, 'knowledge.md');
  fs.writeFileSync(file, 'Use representative samples and verify remaining objects.\n');
  for (const k of c.metadata.first_generation_review.knowledge_application) {
    k.file = file; k.sha256 = sha256File(file); k.line = 1;
    k.quote = 'Use representative samples';
  }
  assert.equal(auditGenerationReview(f.source, f.cases).status, 'references-checked');
  c.metadata.first_generation_review.knowledge_application[0].quote = 'Invented knowledge';
  assert.ok(auditGenerationReview(f.source, f.cases).issues.some(x => x.code === 'FIRST_GENERATION_KNOWLEDGE_EVIDENCE_INVALID'));
  c.metadata.first_generation_review.knowledge_application[0].quote = 'Use representative samples';
  fs.appendFileSync(file, 'Scope changed.\n');
  assert.ok(auditGenerationReview(f.source, f.cases).issues.some(x => x.code === 'FIRST_GENERATION_KNOWLEDGE_EVIDENCE_INVALID'));
});

test('missing cases, unlisted rules and pending directions are reported separately', t => {
  const f = fixture(t);
  f.source.requirement_rules.push({ id: 'RESTORE' });
  f.review.items[0].case_ids = ['NO-SUCH-CASE'];
  f.review.items.push({ ...f.review.items[0], id: 'open-question', status: 'pending', case_ids: [], reason: 'The restore behavior is unspecified' });
  const codes = auditGenerationReview(f.source, f.cases).issues.map(x => x.code);
  for (const code of ['ITEM_CASE_REFERENCE_INVALID', 'ITEM_RULE_CASE_MISMATCH', 'ITEM_PENDING', 'RULE_OUTSIDE_COVERAGE_INVENTORY']) assert.ok(codes.includes(code), code);
});

test('pending and unrelated cases cannot satisfy a declared covered item', t => {
  const f = fixture(t);
  f.cases[0].metadata.rule_ids = ['OTHER'];
  f.cases[0].metadata.design_status = 'needs-confirmation';
  const codes = auditGenerationReview(f.source, f.cases).issues.map(x => x.code);
  assert.ok(codes.includes('COVERED_ITEM_HAS_PENDING_CASE'));
  assert.ok(codes.includes('ITEM_RULE_CASE_MISMATCH'));
  f.review.items[0].case_ids = [];
  assert.ok(auditGenerationReview(f.source, f.cases).issues.some(x => x.code === 'COVERED_ITEM_WITHOUT_CASE'));
});

test('malformed advisory metadata produces findings instead of stopping draft generation', t => {
  const f = fixture(t);
  f.review.items = [null, { id: 'bad', status: 'covered', case_ids: {}, rule_ids: {}, source_refs: [null] }];
  assert.equal(auditGenerationReview(f.source, f.cases).status, 'gaps-found');
  assert.equal(auditGenerationReview({ metadata: {} }, []).status, 'not-recorded');
});

test('generator saves drafts and renders findings with missing review and with invalid references', t => {
  const f = fixture(t), project = path.join(f.dir, 'project.json'), input = path.join(f.dir, 'input.json');
  writeDocument(project, { systems: { demo: { classifier: { explicit: ['demo'] } } }, intelligence: { generation_mode: 'generic-harness-coverage-aware' } });
  // Generation without a rule catalog remains supported. The advisory uses the
  // authored case IDs and cannot introduce executable actions or business rules.
  for (const includeReview of [false, true]) {
    const metadata = { target_system: 'demo' };
    if (includeReview) metadata.generation_review = { ...f.review, items: [{ ...f.review.items[0], case_ids: ['MISSING'] }] };
    writeDocument(input, { title: 'demo', metadata, cases: f.cases });
    const output = path.join(f.dir, includeReview ? 'gaps.json' : 'legacy.json');
    const result = generateCaseSource(input, output, { projectConfig: project });
    const saved = readDocument(output);
    assert.equal(result.generationReview.status, includeReview ? 'gaps-found' : 'not-recorded');
    assert.equal(saved.metadata.generation_review_audit.status, result.generationReview.status);
    assert.match(fs.readFileSync(output + '.table.md', 'utf8'), /生成复核/);
    assert.ok(saved.cases.every(c => c.actions.length === 0));
  }
});

test('one Agent summary follows the complete case list without creating reports or extra cases', t => {
  const f = fixture(t), project = path.join(f.dir, 'project.json');
  writeDocument(project, {systems:{demo:{classifier:{explicit:['demo']}}}});
  const store = require('../tools/output-store');
  const owner = store.requirement({title:'Review summary fixture'});
  const dir = store.allocate(store.area(owner,'cases'),'v');
  const input = path.join(f.dir,'input.json'), output = path.join(dir,'cases.json');
  const summary = '独立视角审阅：初稿1条，未发现遗漏；无新增、修改或未决。<示例>';
  const reviewed_revision=auditGenerationReview({},f.cases).current_revision;
  writeDocument(input,{title:'demo',metadata:{target_system:'demo',generation_review:{...f.review,summary,reviewed_revision}},cases:f.cases});
  const result = generateCaseSource(input,output,{projectConfig:project});
  assert.equal(result.generationReview.summary,summary);
  assert.deepEqual(readDocument(output).cases.map(c=>c.case_id),['ARCHIVE']);
  assert.match(fs.readFileSync(result.tableFile,'utf8'),/Review 摘要.*未发现遗漏.*&lt;示例&gt;.*本版共 1 条/);
  require('../tools/output-report').rebuildRequirement(owner);
  assert.match(fs.readFileSync(output+'.html','utf8'),/Review 摘要.*未发现遗漏.*&lt;示例&gt;/);
  assert.deepEqual(fs.readdirSync(dir).sort(),['cases.json','cases.json.html','cases.json.table.md']);
  assert.equal(auditGenerationReview(f.source,f.cases).summary,undefined);
});

test('generated reviews retain source identity when output is saved elsewhere', t => {
  const f = fixture(t), project = path.join(f.dir, 'project.json'), input = path.join(f.dir, 'input.json');
  const outDir = path.join(f.dir, 'nested'); fs.mkdirSync(outDir);
  writeDocument(project, { systems: { demo: { classifier: { explicit: ['demo'] } } } });
  f.review.items[0].source_refs[0].file = 'requirement.md';
  writeDocument(input, { title: 'demo', metadata: f.source.metadata, cases: f.cases });
  const output = path.join(outDir, 'cases.json');
  generateCaseSource(input, output, { projectConfig: project });
  const saved = readDocument(output);
  assert.equal(saved.metadata.generation_review.items[0].source_refs[0].file, f.evidence);
  const report = auditGenerationReview(saved, saved.cases, { baseDir: outDir });
  assert.ok(!report.issues.some(x => x.code === 'ITEM_SOURCE_INVALID'));
});

function withSelection(f) {
  f.review.version = 2;
  const covered = { status: 'covered', reason: 'Independently specified behavior', case_ids: ['ARCHIVE'] };
  f.review.test_selection = {
    version: 1, reason: 'Representative states with a shared implementation; no extra interaction required',
    partitions: [{ id: 'state', rule_ids: ['AUDIT'], basis: 'Requirement distinguishes accepted requests',
      classes: [{ id: 'accepted', representative: 'ready', expected: 'Audit entry created', ...covered }],
      boundaries: [], boundary_reason: 'Discrete states have no numeric boundary' }],
    interactions: [], case_assignments: [{ case_id: 'ARCHIVE', branch: 'archive-handler', target_ids: ['accepted'], interaction_ids: [] }]
  };
  return f.review.test_selection;
}

test('regeneration keeps an unchanged reviewed revision but drops stale summary on edited steps or expectations',t=>{
  const f=fixture(t), project=path.join(f.dir,'project.json'),input=path.join(f.dir,'input.json');
  writeDocument(project,{systems:{demo:{classifier:{explicit:['demo']}}}});
  withSelection(f); f.review.summary='已核对原文，无新增。';
  const generate=()=>{
    writeDocument(input,{title:'demo',metadata:{target_system:'demo',generation_review:f.review},cases:f.cases});
    return generateCaseSource(input,path.join(f.dir,'out.json'),{projectConfig:project}).generationReview;
  };
  f.review.reviewed_revision=generate().current_revision;
  assert.equal(generate().summary,f.review.summary);
  for(const field of ['steps','expected']) {
    const prior=f.cases[0][field];f.cases[0][field]=field==='steps'?['New step']:'New expectation';
    assert.equal(generate().summary,undefined);
    assert.equal(readDocument(path.join(f.dir,'out.json')).metadata.generation_review.summary,undefined);
    f.cases[0][field]=prior;
  }
});

test('only documented external dependencies defer a case; changing a summary cannot refresh a stale review',t=>{
  const f=fixture(t), s=withSelection(f);
  f.cases[0].metadata.design_status='reviewed';
  f.cases.push({...structuredClone(f.cases[0]),case_id:'REMOTE'});
  const pending={status:'pending',reason:'External sample not yet available',case_ids:['REMOTE']};
  f.review.items.push({...f.review.items[0],id:'pending',...pending});
  s.partitions[0].classes.push({...s.partitions[0].classes[0],id:'remote',...pending});
  s.case_assignments.push({case_id:'REMOTE',branch:'remote',target_ids:['remote'],interaction_ids:[]});
  const inspect=()=>auditGenerationReview(f.source,f.cases);
  f.review.reviewed_revision=inspect().current_revision;
  f.review.summary='Local reviewed; external sample deferred.';
  assert.equal(inspect().ready,false);
  f.review.items[1].pending_kind='resource';
  assert.equal(inspect().ready,true);assert.deepEqual(inspect().eligible_case_ids,['ARCHIVE']);
  assert.throws(()=>require('../tools/generation-review').requireReviewedCases({...f.source,cases:f.cases},f.evidence,['REMOTE']),/GENERATION_REVIEW_REQUIRED/);
  f.cases[0].expected='Different result';f.review.summary='OK';
  assert.equal(inspect().ready,false);assert.ok(inspect().issues.some(i=>i.code==='GENERATION_REVIEW_STALE'));
});

test('v2 requires selection while legacy v1 remains compatible and explicitly unevaluated', t => {
  const f = fixture(t);
  const legacy = auditGenerationReview(f.source, f.cases);
  assert.equal(legacy.status, 'references-checked');
  assert.equal(legacy.test_selection.status, 'not-recorded');
  f.review.version = 2;
  assert.ok(auditGenerationReview(f.source, f.cases).issues.some(i => i.code === 'TEST_SELECTION_NOT_RECORDED'));
  withSelection(f);
  assert.equal(auditGenerationReview(f.source, f.cases).status, 'references-checked');
});

test('one flow may cover multiple independent representatives and boundaries without multiplying cases', t => {
  const f = fixture(t), s = withSelection(f), p = s.partitions[0];
  p.classes.push({ ...p.classes[0], id: 'rejected', representative: 'closed', expected: 'Request rejected' });
  p.boundaries.push({ id: 'limit', values: [9, 10, 11], expected: 'Only permitted samples create entries',
    case_ids: ['ARCHIVE'], status: 'covered', reason: 'All sample results independently asserted in the flow' });
  s.case_assignments[0].target_ids.push('rejected', 'limit');
  const report = auditGenerationReview(f.source, f.cases);
  assert.equal(report.status, 'references-checked');
  assert.equal(report.test_selection.target_count, 3);
  assert.equal(report.test_selection.assigned_case_count, 1);
});

test('same declared coverage requires review of added value; distinct branches remain separate', t => {
  const f = fixture(t), s = withSelection(f);
  f.cases.push({ ...f.cases[0], case_id: 'ARCHIVE-OTHER' });
  s.partitions[0].classes[0].case_ids.push('ARCHIVE-OTHER');
  s.case_assignments.push({ ...s.case_assignments[0], case_id: 'ARCHIVE-OTHER' });
  let report = auditGenerationReview(f.source, f.cases);
  assert.ok(report.issues.some(i => i.code === 'REDUNDANT_SELECTION_REVIEW_REQUIRED'));
  assert.deepEqual(report.test_selection.duplicate_candidates[0].case_ids, ['ARCHIVE', 'ARCHIVE-OTHER']);
  s.case_assignments[1].branch = 'different-storage-handler';
  assert.equal(auditGenerationReview(f.source, f.cases).test_selection.status, 'references-checked');
  s.case_assignments[1].branch = 'archive-handler';
  s.case_assignments[1].additional_value = 'Independent concurrent-request scenario per reviewed requirement';
  assert.equal(auditGenerationReview(f.source, f.cases).test_selection.status, 'references-checked');
});

test('selection gaps include untested classes, missing representatives and broken reverse mappings', t => {
  const f = fixture(t), s = withSelection(f), p = s.partitions[0];
  delete p.classes[0].representative;
  delete p.boundary_reason;
  p.classes.push({ id: 'unknown', representative: null, expected: 'Behavior unspecified', status: 'pending', case_ids: [], reason: 'Requirement ambiguity' });
  s.case_assignments[0].target_ids = ['no-such-class'];
  const codes = auditGenerationReview(f.source, f.cases).issues.map(i => i.code);
  for (const code of ['BOUNDARY_DECISION_REQUIRED', 'SELECTION_SAMPLE_REQUIRED', 'SELECTION_PENDING', 'SELECTION_ASSIGNMENT_INVALID', 'SELECTION_ASSIGNMENT_MISMATCH']) assert.ok(codes.includes(code), code);
  s.partitions = [null, {}, { id: 'bad', classes: [null], boundaries: [null] }];
  s.interactions = [null, { id: 'bad', partition_ids: {} }];
  s.case_assignments = [null, { case_id: 'ARCHIVE', target_ids: {}, interaction_ids: {} }];
  assert.equal(auditGenerationReview(f.source, f.cases).status, 'gaps-found');
});

test('interaction declarations and assignment coverage are checked', t => {
  const f = fixture(t), s = withSelection(f);
  s.interactions.push({ id: 'joint', partition_ids: ['state'], reason: 'An explicitly reviewed interaction', status: 'covered', case_ids: ['ARCHIVE'] });
  s.case_assignments[0].interaction_ids.push('joint');
  assert.equal(auditGenerationReview(f.source, f.cases).status, 'references-checked');
  s.interactions[0].partition_ids.push('missing-partition');
  s.case_assignments = [];
  const codes = auditGenerationReview(f.source, f.cases).issues.map(i => i.code);
  assert.ok(codes.includes('INTERACTION_BASIS_REQUIRED'));
  assert.ok(codes.includes('CASE_WITHOUT_SELECTION'));
});

test('generator preserves v2 selection and surfaces repeated coverage in JSON, CLI result and table', t => {
  const f = fixture(t), s = withSelection(f), project = path.join(f.dir, 'project.json'), input = path.join(f.dir, 'input.json');
  f.cases.push({ ...f.cases[0], case_id: 'ARCHIVE-DUP' });
  s.partitions[0].classes[0].case_ids.push('ARCHIVE-DUP');
  s.case_assignments.push({ ...s.case_assignments[0], case_id: 'ARCHIVE-DUP' });
  writeDocument(project, { systems: { demo: { classifier: { explicit: ['demo'] } } } });
  const rules = [{ id: 'AUDIT', module: 'archive', expected: 'An audit entry references the request',
    evidence_refs: [f.review.items[0].source_refs[0]], preconditions: [], inputs: [],
    review: { status: 'confirmed', reviewer: 'fixture', reason: 'Explicit requirement' } }];
  writeDocument(input, { title: 'demo', requirement_rules: rules, metadata: f.source.metadata, cases: f.cases });
  const output = path.join(f.dir, 'v2.json'), result = generateCaseSource(input, output, { projectConfig: project });
  assert.equal(readDocument(output).metadata.generation_review.version, 2);
  assert.ok(result.generationReview.issues.some(i => i.code === 'REDUNDANT_SELECTION_REVIEW_REQUIRED'));
  assert.match(fs.readFileSync(output + '.table.md', 'utf8'), /REDUNDANT_SELECTION_REVIEW_REQUIRED/);
});
