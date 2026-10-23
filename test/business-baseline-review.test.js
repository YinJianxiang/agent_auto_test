'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { prepareReview, renderReview } = require('../tools/business-baseline-review');
const { collectRuleEvidence } = require('../tools/business-baseline-review');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

test('rule evidence pins source and rejects changed quotations', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rule-evidence-'));
  const file = path.join(dir, 'source.md');
  try {
    fs.writeFileSync(file, 'Title\nROI = income / cost\n');
    const baseline = { cases: [{ case_id: 'R1', metadata: { evidence_refs: [{ file, quote: 'ROI = income / cost' }] } }] };
    const refs = collectRuleEvidence(baseline);
    assert.equal(refs[0].line, 2);
    assert.match(refs[0].sha256, /^[a-f0-9]{64}$/);
    fs.writeFileSync(file, 'Changed rule');
    assert.throws(() => collectRuleEvidence(baseline), /RULE_EVIDENCE_MISMATCH/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('business baseline needs no actions and identical text is not semantic approval', () => {
  const source = { metadata: { provenance: 'agent-curated-draft' }, cases: [{ case_id: 'A', title: 'usage', expected: '30%' }] };
  const report = prepareReview(source, source, {});
  assert.equal(report.coverage, null);
  assert.equal(report.rules[0].verdict, 'pending');
  assert.deepEqual(report.rules[0].generated_case_ids, []);
  assert.equal(report.baseline_provenance.provenance, 'agent-curated-draft');
  assert.match(renderReview(report), /30%/);
});

test('ambiguous IDs and empty baselines cannot produce review packets', () => {
  const c = { case_id: 'A', title: 'a', expected: 'x' };
  assert.throws(() => prepareReview({ cases: [] }, { cases: [c] }), /EMPTY_CASES/);
  assert.throws(() => prepareReview({ cases: [c, c] }, { cases: [c] }), /DUPLICATE_CASE_ID/);
});
