'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { waitForCondition } = require('../tools/ui-wait');
const { waitForPageReady } = require('../tools/context-preflight');
const { performBusinessAction, waitSettled } = require('../tools/business-actions');

test('polling reads immediately and starts stability over after a transient mismatch', async () => {
  let elapsed = 0;
  const budgets = [];
  const clock = { now: () => elapsed, pause: async ms => { elapsed += ms; } };
  await waitForCondition(() => true, { ...clock, timeout: 100 });
  assert.equal(elapsed, 0);
  await waitForCondition(remaining => {
    budgets.push(remaining);
    return elapsed !== 20;
  }, { ...clock, timeout: 100, interval: 20, stable: 35 });
  assert.deepEqual(budgets, [100, 80, 60, 40, 25]);
});

test('one budget bounds slow reads and final pause; late success cannot pass', async () => {
  let elapsed = 0;
  const options = { now: () => elapsed, pause: async ms => { elapsed += ms; }, timeout: 65, interval: 50 };
  await assert.rejects(waitForCondition(() => false, options), /UI_WAIT_TIMEOUT/);
  assert.equal(elapsed, 65);
  await assert.rejects(waitForCondition(() => { elapsed += 66; return true; }, options), /UI_WAIT_TIMEOUT/);
  await assert.rejects(waitForCondition(() => new Promise(() => {}), {timeout: 30}), /UI_WAIT_TIMEOUT/);
});

test('a read failure is not swallowed or retried', async () => {
  let calls = 0;
  await assert.rejects(waitForCondition(async () => { calls++; throw new Error('page closed'); }), /page closed/);
  assert.equal(calls, 1);
});

test('page readiness caps text reads and rejects navigation during checks', async () => {
  let route = 0;
  const budgets = [];
  const page = {
    url: () => `https://local.invalid/#${route}`,
    locator: () => ({ innerText: async ({ timeout }) => { budgets.push(timeout); route++; return 'loaded'; } }),
  };
  await assert.rejects(waitForPageReady(page, {
    timeout_ms: 125, stable_ms: 10, checks: [{ id: 'title', kind: 'text', expected: 'loaded' }],
  }), /CONTEXT_PRECONDITION_FAILED/);
  assert.ok(budgets.length && budgets.every(ms => ms > 0 && ms <= 125));
});

test('local UI waits handle late loading, hidden masks, delayed messages and persistent loading', async t => {
  const browser = await chromium.launch({ headless: true });
  t.after(() => browser.close());
  const page = await browser.newPage({ offline: true });
  await page.setContent('<main hidden><div class="el-loading-mask">hidden</div></main><div hidden id="mask" class="el-loading-mask">busy</div>');
  await page.evaluate(() => {
    const mask = document.querySelector('#mask');
    setTimeout(() => { mask.hidden = false; }, 80);
    setTimeout(() => { mask.hidden = true; document.body.dataset.done = 'yes'; }, 450);
  });
  await waitSettled(page, 3000);
  assert.equal(await page.locator('body').getAttribute('data-done'), 'yes');
  await page.evaluate(() => { setTimeout(() => document.body.append('complete'), 450); });
  await performBusinessAction(page, { action: 'expect-message', text: 'complete', timeout_ms: 2000 });
  await page.locator('#mask').evaluate(el => { el.hidden = false; });
  await assert.rejects(waitSettled(page, 150), /UI_WAIT_TIMEOUT/);
});
