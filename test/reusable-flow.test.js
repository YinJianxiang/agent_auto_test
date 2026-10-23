'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { writeDocument, readDocument, sha256File } = require('../tools/common');
const { attachReusableFlows } = require('../tools/reusable-flow');
const { executableIssues } = require('../tools/case-source');
const { generateCaseSource } = require('../tools/case-generator');

function setup(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'reusable-flow-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const source = path.join(dir, 'source.json'), run = path.join(dir, 'run.json'), library = path.join(dir, 'flows.json');
  writeDocument(source, { cases: [{ case_id: 'old', actions: [
    { action: 'goto', url: '/report' },
    { action: 'fill', selector: '#book', value: 'old' },
    { action: 'expect-visible', selector: '#report' },
  ] }] });
  writeDocument(run, { status: 'completed', case_source_revision: 'sha256:' + sha256File(source),
    summary: { outcome: 'PASS', all_finished: true, cleanup_status: 'cleaned' },
    results: { old: { attempts: [{ outcome: 'PASS', evidence_mode: 'live', completed_at: '2026-10-10' }] } } });
  const flow = { id: 'query', system: 'demo', proof: {
    source: { file: source, sha256: sha256File(source) }, run: { file: run, sha256: sha256File(run) }, case_id: 'old',
  }, action_indexes: [0, 1, 2], parameters: { book: { type: 'string', bindings: [{ action_index: 1, field: 'value' }] } }, steps: ['Open report', 'Select {{book}}'] };
  writeDocument(library, { flows: [flow] });
  const c = { case_id: 'new', title: 'Business requirement', expected: 'Independent expected result', steps: [], actions: [],
    metadata: { flow_ref: { id: 'query', params: { book: 'new-book' } } } };
  const bind = value => attachReusableFlows([value || c], {}, library, 'demo')[0];
  return { dir, source, run, library, flow, c, bind };
}

test('flow fills missing operations, preserves expectation, and never treats navigation checks as business assertions', t => {
  const f = setup(t), c = f.bind();
  assert.equal(c.expected, f.c.expected);
  assert.deepEqual(c.steps, ['Open report', 'Select new-book']);
  assert.equal(c.actions[1].value, 'new-book');
  assert.deepEqual(f.c.actions, []);
  assert.ok(executableIssues(c).includes('reused operations require independent business assertion bindings'));
  const repeated = f.bind(c);
  assert.equal(repeated.metadata.flow_binding.status, 'expanded');
  assert.ok(executableIssues(repeated).includes('reused operations require independent business assertion bindings'));
  c.metadata.assertion_bindings = [{ requirement_id: 'new', action_index: 2 }];
  assert.ok(executableIssues(c).length);
  c.actions.push({ action: 'expect-text', selector: '#result', text: 'Independent expected result' });
  c.metadata.assertion_bindings = [{ requirement_id: 'new', action_index: 3 }];
  assert.deepEqual(executableIssues(c), []);
  for (const content of [{ steps: ['authored'] }, { actions: [{ action: 'click', selector: '#authored' }] }]) {
    const original = { ...f.c, ...content }, result = f.bind(original);
    assert.equal(result.metadata.flow_binding.status, 'existing-content-preserved');
    assert.deepEqual(result.actions, original.actions);
    assert.deepEqual(result.steps, original.steps);
  }
});

test('missing parameters, wrong systems, ambiguity and changed evidence never produce partial operations', t => {
  const f = setup(t);
  const missing = f.bind({ ...f.c, metadata: { flow_ref: { id: 'query' } } });
  assert.equal(missing.metadata.flow_binding.status, 'unavailable');
  assert.deepEqual(missing.actions, []);
  assert.equal(f.bind({ ...f.c, metadata: { ...f.c.metadata, target_system: 'other' } }).metadata.flow_binding.status, 'flow-not-found');
  writeDocument(f.library, { flows: [f.flow, f.flow] });
  assert.throws(() => f.bind(), /DUPLICATE_OR_MISSING_PROJECT_ASSET_ID/);
  writeDocument(f.library, { flows: [f.flow] });
  fs.appendFileSync(f.source, ' ');
  assert.equal(f.bind().metadata.flow_binding.reason, 'stale-flow-evidence');
  assert.deepEqual(f.bind().steps, []);
});

test('failed or dry-run historical evidence cannot be reused even with updated hashes', t => {
  const f = setup(t);
  for (const change of [{ outcome: 'FAIL' }, { evidence_mode: 'dry-run' }]) {
    const run = readDocument(f.run);
    Object.assign(run.results.old.attempts[0], { outcome: 'PASS', evidence_mode: 'live' }, change);
    writeDocument(f.run, run);
    f.flow.proof.run.sha256 = sha256File(f.run);
    writeDocument(f.library, { flows: [f.flow] });
    assert.equal(f.bind().metadata.flow_binding.reason, 'unverified-flow-evidence');
  }
});

test('generator expands explicit source flow references and renders readable steps without inheriting old PASS', t => {
  const f = setup(t), catalog = path.join(f.dir, 'catalog.json'), input = path.join(f.dir, 'input.json'), output = path.join(f.dir, 'output.json');
  writeDocument(catalog, { systems: { demo: { classifier: { explicit: ['demo'] } } }, intelligence: { generation_mode: 'business-knowledge-plan' } });
  writeDocument(input, { title: 'demo', metadata: { target_system: 'demo', flow_library: f.library, flow_ref: f.c.metadata.flow_ref },
    cases: [{ ...f.c, metadata: {} }] });
  const generated = generateCaseSource(input, output, { projectConfig: catalog });
  const c = readDocument(output).cases[0];
  assert.equal(c.metadata.flow_binding.status, 'expanded');
  assert.equal(c.expected, f.c.expected);
  assert.equal(c.metadata.execution_status, 'blocked');
  assert.match(fs.readFileSync(generated.tableFile, 'utf8'), /Select new-book/);
  assert.ok(executableIssues(c).includes('reused operations require independent business assertion bindings'));
});
