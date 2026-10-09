'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');
const { performAction } = require('../tools/playwright-runner');
const { actionValidationIssues } = require('../tools/action-contract');
const fixture = require('../test/fixtures/material-rule.json');
const original = require('../cases/generated/tapd-1166882899001024836.json').cases.find((c) => c.case_id.endsWith('UI-002'));

// Inputs and expected verdicts are independent: the oracle is a reviewed literal
// table in material-rule.json; this local model is deliberately mutated below.
const samples = [
  ['M01', 9.99, 0.5], ['M02', 10, 0.5], ['M03', 10.01, 0.19], ['M04', 10.01, 0.2],
  ['M05', 10.01, 0.21], ['M06', 10.01, 0.39], ['M07', 10.01, 0.4], ['M08', 10.01, 0.41],
];
const variants = ['correct', 'cost-inclusive', 'iaa-inclusive', 'iap-inclusive', 'or-instead-of-and',
  'wrong-metric', 'empty', 'missing-row', 'duplicate-row', 'extra-row', 'wrong-id', 'missing-column', 'reordered'];
const headers = ['素材 ID', '消耗', 'ROI', 'IAA 测出', 'IAP 测出'];
const escape = (v) => String(v).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');

function render(variant) {
  let rows = samples.map(([id, cost, roi]) => {
    const costPass = variant === 'cost-inclusive' ? cost >= 10 : cost > 10;
    const iaa = variant === 'iaa-inclusive' ? roi >= 0.2 : roi > 0.2;
    const iap = variant === 'iap-inclusive' ? roi >= 0.4 : roi > 0.4;
    const combine = (a, b) => variant === 'or-instead-of-and' ? a || b : a && b;
    return [id, cost, roi, combine(costPass, iaa) ? '是' : '否', combine(costPass, iap) ? '是' : '否'];
  });
  if (variant === 'wrong-metric') rows[7][2] = 0.01;
  if (variant === 'empty') rows = [];
  if (variant === 'missing-row') rows.pop();
  if (variant === 'duplicate-row') rows[1] = [...rows[0]];
  if (variant === 'extra-row') rows.push(['extra', 20, 0.5, '是', '是']);
  if (variant === 'wrong-id') rows[7][0] = 'unknown';
  if (variant === 'reordered') rows.reverse();
  const columns = headers.map((h) => variant === 'missing-column' && h === 'ROI' ? '未知列' : h);
  return `<html><meta charset="utf-8"><body><h1>本地测出条件反例验证</h1><p>${original.actions.filter((a) => a.action === 'expect-text').map((a) => escape(a.text)).join(' · ')}</p>
    <table id="material-results"><thead><tr>${columns.map((h) => `<th>${escape(h)}</th>`).join('')}</tr></thead>
    <tbody>${rows.map((r) => `<tr>${r.map((v) => `<td>${escape(v)}</td>`).join('')}</tr>`).join('')}</tbody></table></body></html>`;
}

async function main() {
  const output = path.resolve(__dirname, '../.test-workbench/reports/material-rule-verification');
  fs.mkdirSync(output, { recursive: true });
  const action = fixture.cases[0].actions[0];
  assert.deepEqual(actionValidationIssues([action]), []);
  const browser = await chromium.launch({ headless: true });
  const results = [];
  try {
    const page = await browser.newPage();
    for (const variant of variants) {
      await page.setContent(render(variant));
      for (const check of original.actions.filter((a) => a.action === 'expect-text')) await performAction(page, check, { values: {} });
      const shouldPass = ['correct', 'reordered'].includes(variant);
      let actual, error = null;
      try { actual = await performAction(page, action, { values: {} }); }
      catch (e) { error = e.message; }
      if (shouldPass) assert.equal(error, null, `${variant}: expected acceptance`);
      else assert.match(error || '', /^ASSERTION_FAILED:/, `${variant}: mutation must be rejected by an assertion`);
      if (['correct', 'iaa-inclusive'].includes(variant)) await page.screenshot({ path: path.join(output, `${variant}.png`), fullPage: true });
      results.push({ variant, old_text_checks: 'PASS', new_check: error ? 'FAIL' : 'PASS', expected_check: shouldPass ? 'PASS' : 'FAIL',
        verification: 'PASS', error, actual: actual || null });
    }
  } finally { await browser.close(); }
  const report = { scope: 'local Chromium fixture through real performAction; not a live business run',
    source_case: fixture.metadata.source_case, generated_at: new Date().toISOString(),
    summary: { accepted_controls: 2, rejected_mutations: 11, verified_scenarios: results.length }, results };
  fs.writeFileSync(path.join(output, 'report.json'), `${JSON.stringify(report, null, 2)}\n`);
  console.log(JSON.stringify({ report: path.join(output, 'report.json'), ...report.summary }, null, 2));
}

if (require.main === module) main().catch((error) => { console.error(error.stack); process.exitCode = 1; });
module.exports = { render };
