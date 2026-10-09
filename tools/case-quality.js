'use strict';

const { readDocument, writeDocument } = require('./common');

// Static review signals, not a claim that the business requirement is covered.
function assessCaseQuality(source) {
  const cases = source.cases || [];
  const signatures = new Map();
  const reviews = cases.map((item) => {
    const actions = item.actions || [];
    const issues = [];
    const assertions = actions.filter((a) => /^(expect-|assert-)/.test(a.action || '')
      || ['inspect-table', 'inspect-workbook', 'compare-table-with-response'].includes(a.action)
      || (a.expect && Object.keys(a.expect).length > 0)
      || ['expectStatus', 'expectJson', 'expectBodyIncludes', 'expectHeaders'].some((key) => a[key] !== undefined));
    if (!actions.length) issues.push('NO_ACTIONS');
    else if (!assertions.length) issues.push('NO_EXPLICIT_ASSERTION');
    if (assertions.length && assertions.every((a) => ['expect-url', 'expect-visible', 'expect-text'].includes(a.action))) {
      issues.push('PRESENTATION_ASSERTIONS_ONLY');
    }
    if (assertions.some((a) => a.action === 'expect-text' && a.selector === 'body')) issues.push('GLOBAL_BODY_TEXT');
    if (actions.some((a) => ['assert-all-rows', 'assert-all-table-dates-in-range', 'assert-column-range'].includes(a.action))
      && !actions.some((a) => a.action === 'expect-table-row-count' && (Number(a.min) > 0 || Number(a.count) > 0))) issues.push('REVIEW_EMPTY_RESULT_GUARD');
    if ((item.metadata?.oracle_type === 'table-columns' || /字段顺序|表头.*顺序/.test(item.expected || ''))
      && actions.length && !actions.some((a) => ['expect-table-columns', 'expect-file-columns'].includes(a.action) && a.ordered !== false)) {
      issues.push('COLUMN_ORDER_NOT_ASSERTED');
    }
    if (actions.length) {
      const signature = JSON.stringify(actions);
      if (signatures.has(signature)) issues.push('DUPLICATE_ACTION_SEQUENCE');
      else signatures.set(signature, item.case_id);
    }
    return { case_id: item.case_id, title: item.title, action_count: actions.length, assertion_count: assertions.length, issues };
  });
  return {
    method: 'static-review-signals-v1',
    limitation: 'Signals require review; assertions and action counts do not prove business coverage or execution success.',
    summary: {
      total: reviews.length,
      with_actions: reviews.filter((r) => r.action_count > 0).length,
      with_explicit_assertions: reviews.filter((r) => r.assertion_count > 0).length,
      issue_counts: reviews.flatMap((r) => r.issues).reduce((out, issue) => { out[issue] = (out[issue] || 0) + 1; return out; }, {}),
    },
    cases: reviews,
  };
}

if (require.main === module) {
  const [input, output] = process.argv.slice(2);
  if (!input) throw new Error('Usage: node tools/case-quality.js <source.json|yaml> [report.json]');
  const report = assessCaseQuality(readDocument(input));
  if (output) writeDocument(output, report);
  console.log(JSON.stringify(output ? report.summary : report, null, 2));
}

module.exports = { assessCaseQuality };
