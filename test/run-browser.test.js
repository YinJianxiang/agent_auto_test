'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { withRunBrowser, closeContexts, navigate, readonlyPageKey } = require('../tools/run-browser');

test('run owns one lazy headless launch and releases it on rejected work', async () => {
  let launched = 0, closed = 0, executed = 0;
  const engine = { async launch(options) {
    assert.deepEqual(options, { headless: true });
    launched++;
    return { isConnected: () => true, close: async () => { closed++; } };
  } };
  await withRunBrowser(async () => {}, engine);
  assert.equal(launched, 0);
  await assert.rejects(withRunBrowser(async acquire => {
    const [a, b] = await Promise.all([acquire(), acquire()]);
    assert.equal(a, b);
    executed++;
    throw Error('uncertain submission');
  }, engine), /uncertain submission/);
  assert.deepEqual({ launched, closed, executed }, { launched: 1, closed: 1, executed: 1 });
});

test('same browser, isolated contexts and tabs; a disconnected browser is replaced only on next acquisition', async () => {
  let replacement;
  await withRunBrowser(async acquire => {
    const browser = await acquire();
    const state = { cookies: [], origins: [{ origin: 'http://localhost', localStorage: [{ name: 'role', value: 'A' }] }] };
    const contexts = await Promise.all([state, state, undefined].map(storageState => browser.newContext({ storageState })));
    const pages = await Promise.all(contexts.map(async context => {
      const page = await context.newPage();
      await page.route('**/*', route => route.fulfill({ body: '<body>local</body>', contentType: 'text/html' }));
      await page.goto('http://localhost/');
      return page;
    }));
    await pages[0].evaluate(() => { localStorage.role = 'changed'; });
    assert.deepEqual(await Promise.all(pages.map(page => page.evaluate(() => localStorage.role))), ['changed', 'A', undefined]);
    const popup = await contexts[0].newPage();
    await closeContexts(contexts.values());
    assert.ok(popup.isClosed() && pages.every(page => page.isClosed()));
    assert.equal(await acquire(), browser);
    await browser.close();
    replacement = await acquire();
    assert.notEqual(replacement, browser);
    assert.ok(replacement.isConnected());
  });
  assert.equal(replacement.isConnected(), false);
});

test('context close failure does not prevent sibling cleanup', async () => {
  let released = false;
  await assert.rejects(closeContexts([{ close() { throw Error('close failed'); } },
    { async close() { released = true; } }]), /close failed/);
  assert.equal(released, true);
});

test('only serial opt-in assertions lease a healthy same-actor page once, resetting scroll and evicting modal pages', async () => {
  const metadata = { reuse_readonly_page: true };
  const actions = [{ action: 'goto', url: 'http://localhost/', reuse_if_current: true }, { action: 'expect-text' }];
  const key = readonlyPageKey({ metadata, actions });
  assert.ok(key);
  assert.equal(readonlyPageKey({ actions }), undefined);
  for (const mode of ['read', 'write']) assert.equal(readonlyPageKey({ metadata: { ...metadata, execution: { mode } }, actions }), undefined);
  for (const action of ['click', 'mock-response', 'api-request']) assert.equal(readonlyPageKey({ metadata, actions: [...actions, { action }] }), undefined);
  assert.equal(readonlyPageKey({ metadata, actions: [...actions, { action: 'expect-text', actor: 'other' }] }), undefined);
  await withRunBrowser(async acquire => {
    const browser = await acquire();
    const page = await browser.newPage();
    await page.route('**/*', route => route.fulfill({ body: '<body style="height:3000px">Ready</body>', contentType: 'text/html' }));
    await page.goto(actions[0].url);
    await page.evaluate(() => scrollTo(0, 400));
    assert.ok(acquire.park(key, page));
    const [lease, other] = await Promise.all([acquire.take(key), acquire.take(key)]);
    assert.equal(lease.page, page);
    assert.equal(other, undefined);
    assert.equal(await page.evaluate(() => scrollY), 0);
    await page.setContent('<dialog open>blocked</dialog>');
    assert.ok(acquire.park(key, page));
    assert.equal(await acquire.take(key), undefined);
    assert.ok(page.isClosed());
  });
});

test('navigation is skipped only for exact same URL with explicit opt-in', async () => {
  const calls = [];
  const page = { url: () => 'http://localhost/page', goto: url => calls.push(url), waitForLoadState: state => calls.push(state) };
  const reuse = { reuse_if_current: true };
  await navigate(page, '/page', reuse, 'http://localhost');
  await navigate(page, page.url(), {});
  await navigate(page, page.url(), { ...reuse, new_page: true });
  await navigate(page, page.url() + '?changed', reuse);
  assert.deepEqual(calls, ['domcontentloaded', page.url(), page.url(), page.url() + '?changed']);
});
