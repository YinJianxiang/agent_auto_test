'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { ROOT, writeDocument, sha256File } = require('../tools/common');
const { createTestTask } = require('../tools/test-task-state');
const { createRun } = require('../tools/run-state');
const { executeRun } = require('../tools/playwright-runner');

test('URL assertions wait for asynchronous navigation and still fail on a wrong destination', async t => {
  const browser = await require('playwright').chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  const server = http.createServer((_request, response) => response.end('route-test'));
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => { server.closeAllConnections(); server.close(); });
  await page.goto(`http://127.0.0.1:${server.address().port}/`);
  await page.evaluate(() => { setTimeout(() => { location.hash = 'ready'; }, 100); });
  const { performAction } = require('../tools/playwright-runner');
  await performAction(page, { action: 'expect-url', includes: '#ready', timeout: 2000 }, { values: {} });
  await assert.rejects(performAction(page, { action: 'expect-url', includes: '#wrong', timeout: 100 }, { values: {} }), /ASSERTION_FAILED/);
});

test('new-page navigation preserves browser authentication storage and changes active tab', async t => {
  const server = http.createServer((request, response) => {
    response.setHeader('Content-Type', 'text/html');
    if (request.url === '/seed') response.end('<script>localStorage.setItem("session", "shared");window.name="original";document.write("seeded")</script>');
    else response.end('<script>document.write(localStorage.getItem("session")+"|"+(window.name||"fresh"))</script>');
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}`;
  const id = randomUUID();
  const ref = `.test-workbench/new-page-tests/${id}/cases.json`;
  writeDocument(path.join(ROOT, ref), { cases: [{ case_id: 'NEW-PAGE', title: 'New page', steps: ['Navigate in same context'], expected: 'Shared storage, fresh tab', actions: [
    { action: 'goto', url: `${base}/seed` },
    { action: 'expect-text', selector: 'body', text: 'seeded' },
    { action: 'goto', url: `${base}/check`, new_page: true },
    { action: 'expect-text', selector: 'body', text: 'shared|fresh' },
  ] }] });
  const task = createTestTask({ schema_version: 1, test_task_id: `NEW-PAGE-${id}`, title: 'New page navigation', status: 'planned',
    case_source: { kind: 'file', ref, revision: `sha256:${sha256File(path.join(ROOT, ref))}` }, selection: { mode: 'all', case_ids: [] },
    environment_ref: 'test-210', actors: { primary: { account_profile: 'anonymous' } }, execution_policy: { allowed: [], forbidden: [] }, data_refs: [] });
  const run = createRun({ taskFile: task.file });
  const result = await executeRun({ runFile: run.file });
  assert.equal(result.summary.outcome, 'PASS');
});
