'use strict';
// Synthetic fixtures only: explicit single-goal test cases, not business review.
module.exports = function reviewFixture(c) {
  c.metadata.first_generation_review = { version: 2, reviewer: 'synthetic-test-fixture', objective: c.title,
    scenario: { business_line: 'fixture', content_type: 'fixture', entry: 'fixture page', object: 'fixture object' },
    knowledge_application: ['business', 'method'].map(kind => ({ kind, file: __filename,
      sha256: require('crypto').createHash('sha256').update(require('fs').readFileSync(__filename)).digest('hex'),
      locator: 'synthetic fixture', line: 1, quote: "'use strict';", decision: 'adopt', reason: 'Synthetic fixture only',
      application: 'Use literal fixture inputs and expected result', step_indices: c.steps.map((_, i) => i) })),
    cohesion_reason: 'Synthetic fixture performs one literal requirement assertion',
    case_revision: require('../../tools/first-generation-quality').definition(c), resources: [],
    checks: [{ id: 'literal', step_indices: c.steps.map((_, i) => i), expected: c.expected,
      origin: 'requirement', basis: 'Explicit literal in the local test fixture', requires: [], depends_on: [], gates_acceptance: true,
      sources: [{ ref: 'synthetic-test-fixture', locator: 'literal', quote: c.expected }],
      operation_path: { kind: 'document', evidence: 'synthetic-test-fixture', action: c.steps.join('; '), observable_result: c.expected } }] };
  return c;
};
