'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { performAction, actionValidationIssues } = require('../tools/playwright-runner');
const { build } = require('../scripts/create-drama-fixture-task');

test('business selectors and predicates resolve fixture references through the shared runner', async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage();
    await page.setContent('<input id="book"><div class="el-select-dropdown"><div class="el-select-dropdown__item">41000000561</div></div>');
    await page.locator('.el-select-dropdown__item').evaluate((e) => e.addEventListener('click', () => e.setAttribute('data-chosen','yes')));
    await performAction(page, { action:'remote-select', selector:'#book', search:'${RESULT:fixtures.dramas.rows.0.book_id}', option:'${RESULT:fixtures.dramas.rows.0.book_id}' },
      { values:{ fixtures:{ dramas:{ rows:[{ book_id:'41000000561' }] } } } });
    assert.equal(await page.locator('#book').inputValue(), '41000000561');
    assert.equal(await page.locator('.el-select-dropdown__item').getAttribute('data-chosen'), 'yes');
  } finally { await browser.close(); }
});

test('calendar action commits readonly date inputs through calendar clicks', async () => {
  const browser = await chromium.launch({ headless:true });
  try {
    const page = await browser.newPage();
    await page.setContent(`<input readonly placeholder="开始日期"><input readonly placeholder="结束日期">
      <div class="el-date-range-picker"><div class="el-date-range-picker__content">2026 年 9 月
      <table><tr><td class="available">30</td></tr></table></div></div>
      <script>let n=0;document.querySelector('td').onclick=()=>{document.querySelectorAll('input')[n++].value='2026-09-30';};</script>`);
    await performAction(page, { action:'set-date-range', mode:'calendar', value:['2026-09-30','2026-09-30'] }, { values:{} });
    assert.equal(await page.getByPlaceholder('结束日期').inputValue(), '2026-09-30');
    assert.equal(await page.getByPlaceholder('开始日期').getAttribute('readonly'), '');
  } finally { await browser.close(); }
});

test('standard drama task uses supported actions and declares independent expected record counts', () => {
  const { rows, actions } = build('2026-09-30');
  assert.deepEqual(actionValidationIssues(actions), []);
  assert.equal(rows.length, 4);
  assert.equal(rows.filter((r) => r.user_name === '-1').length, 2);
  assert.deepEqual(actions.filter((a) => a.action === 'assert-three-table-filter-linkage').map((a) => a.expected_rows), [[2,2,2],[1,1,1]]);
});
