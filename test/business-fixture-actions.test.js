'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { performAction, actionValidationIssues } = require('../tools/playwright-runner');
const { build } = require('../scripts/create-drama-fixture-task');

test('click can wait for its response and retain only explicitly selected request fields', async () => {
  const browser = await chromium.launch({headless:true});
  try {
    const page = await browser.newPage();
    await page.route('https://fixture.test/**',async route=>{
      if (route.request().url().endsWith('/query')) {
        await new Promise(resolve=>setTimeout(resolve,250));
        await route.fulfill({json:{ok:true}});
      } else await route.fulfill({contentType:'text/html',body:`<button onclick="fetch('/query',{method:'POST',body:JSON.stringify({bookIds:['1','2'],secret:'do-not-save'})})">Go</button>`});
    });
    await page.goto('https://fixture.test/');
    const result = await performAction(page,{action:'click',selector:'button',response_path_suffix:'/query',request_fields:['bookIds']},{values:{}});
    assert.deepEqual(result.request_fields,{bookIds:['1','2']});
    assert.equal(result.status,200);
    assert.equal(JSON.stringify(result).includes('do-not-save'),false);
  } finally { await browser.close(); }
});

test('linked row counts wait for asynchronous results and reject persistent mismatch', async () => {
  const browser = await chromium.launch({headless:true});
  try {
    const page = await browser.newPage();
    await page.setContent(['选剧&素材生产','测剧','追剧'].map(title => `<div class="process-section"><div class="module-title">${title}</div><table><tbody><tr><td>old</td></tr></tbody></table></div>`).join(''));
    await page.evaluate(()=>setTimeout(()=>document.querySelectorAll('tbody').forEach(e=>e.insertAdjacentHTML('beforeend','<tr><td>new</td></tr>')),800));
    const result = await performAction(page,{action:'assert-three-table-filter-linkage',expected_rows:[2,2,2],timeout_ms:3000},{values:{}});
    assert.deepEqual(result.row_counts,[2,2,2]);
    await assert.rejects(performAction(page,{action:'assert-three-table-filter-linkage',expected_rows:[3,3,3],timeout_ms:400},{values:{}}),/linked row counts/);
  } finally { await browser.close(); }
});

test('remote multi-select remains addressable after its placeholder disappears', async () => {
  const browser = await chromium.launch({headless:true});
  try {
    const page = await browser.newPage();
    await page.setContent(`<div class="filter-item">剧名/剧 ID<input class="el-select__input" placeholder="请输入剧ID或名称"></div>
      <div class="el-select-dropdown"><div class="el-select-dropdown__item">first</div><div class="el-select-dropdown__item">second</div></div>
      <script>document.querySelectorAll('.el-select-dropdown__item').forEach(e=>e.onclick=()=>{window.popupClosed=false;document.querySelector('input').removeAttribute('placeholder');e.dataset.chosen='yes';});document.querySelector('input').onkeydown=e=>{if(e.key==='Escape')window.popupClosed=true;};</script>`);
    const action = build('2026-10-10').actions.find(a=>a.action==='remote-select');
    page.setDefaultTimeout(1500);
    for (const option of ['first','second']) await performAction(page, {...action, search:option, option}, {values:{}});
    assert.equal(await page.locator('[data-chosen="yes"]').count(),2);
    assert.equal(await page.evaluate(()=>window.popupClosed),true);
  } finally { await browser.close(); }
});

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

test('calendar can target active inputs while hidden tabs retain identical placeholders', async () => {
  const browser = await chromium.launch({ headless:true });
  try {
    const page = await browser.newPage();
    await page.setContent(`<div hidden><input placeholder="开始日期" value="old"><input placeholder="结束日期" value="old"></div>
      <main><input readonly placeholder="开始日期"><input readonly placeholder="结束日期"></main>
      <div class="el-date-range-picker"><div class="el-date-range-picker__content">2026 年 10 月
      <table><tr><td class="available">6</td></tr></table></div></div>
      <script>let n=0;document.querySelector('td').onclick=()=>{document.querySelectorAll('main input')[n++].value='2026-10-06';};</script>`);
    await performAction(page, { action:'set-date-range', mode:'calendar', value:['2026-10-06','2026-10-06'],
      selector:{start_css:'main input[placeholder="开始日期"]',end_css:'main input[placeholder="结束日期"]'} }, {values:{}});
    assert.equal(await page.locator('main input').first().inputValue(), '2026-10-06');
    assert.equal(await page.locator('div[hidden] input').first().inputValue(), 'old');
  } finally { await browser.close(); }
});

test('element counts wait for a transitioning old table to disappear and reject a persistent mismatch',async()=>{
  const browser=await chromium.launch({headless:true});
  try{
    const page=await browser.newPage();
    await page.setContent('<div class="table"></div><div class="table" id="old"></div><script>setTimeout(()=>document.querySelector("#old").remove(),200)</script>');
    await performAction(page,{action:'expect-count',selector:'.table',value:1,timeout_ms:2000},{values:{}});
    await assert.rejects(()=>performAction(page,{action:'expect-count',selector:'.table',value:2,timeout_ms:100},{values:{}}),/ASSERTION_FAILED: count 1 != 2/);
  }finally{await browser.close();}
});

test('standard drama task uses supported actions and declares independent expected record counts', () => {
  const { rows, actions } = build('2026-09-30');
  assert.deepEqual(actionValidationIssues(actions), []);
  assert.equal(rows.length, 4);
  assert.equal(rows.filter((r) => r.user_name === '-1').length, 2);
  assert.deepEqual(actions.filter((a) => a.action === 'assert-three-table-filter-linkage').map((a) => a.expected_rows), [[2,2,2],[1,1,1]]);
});
