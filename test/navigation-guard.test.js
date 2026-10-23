'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const path = require('node:path');
const fs = require('node:fs');
const { randomUUID } = require('node:crypto');
const { ROOT, writeDocument, readDocument, sha256File } = require('../tools/common');
const { createTestTask } = require('../tools/test-task-state');
const { createRun } = require('../tools/run-state');
const { executeRun } = require('../tools/playwright-runner');

async function runScenario(t, html, expected) {
  const server = http.createServer((_req, res) => { res.setHeader('Content-Type', 'text/html'); res.end(html); });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => { server.closeAllConnections(); server.close(); });
  const id = `NAV-${randomUUID()}`, ref = `.test-workbench/navigation-guard/${id}.json`;
  const url = `http://127.0.0.1:${server.address().port}/#target`;
  const c = { case_id: 'FILTER', title: 'Page gate before filter assertion', steps: ['Navigate', 'Check filter'], expected: 'Filter exists',
    actions: [{ action: 'goto', url, phase: 'navigation' },
      { action: 'expect-visible', selector: '#filter', timeout: 150, phase: 'business' }],
    metadata: { page_ready: { timeout_ms: 1300, stable_ms: 200, checks: [
      { id: 'route', kind: 'route', expected: '/#target' },
      { id: 'landmark', kind: 'visible', selector: '#page-identity' }] } } };
  writeDocument(path.join(ROOT, ref), { cases: [c] });
  const task = createTestTask({ schema_version: 1, test_task_id: id, title: id, status: 'planned',
    case_source: { kind: 'file', ref, revision: `sha256:${sha256File(path.join(ROOT, ref))}` }, selection: { mode: 'all', case_ids: [] },
    environment_ref: 'test-210', actors: { primary: { account_profile: 'anonymous' } }, execution_policy: { allowed: [], forbidden: [] }, data_refs: [] });
  const run = createRun({ taskFile: task.file });
  await executeRun({ runFile: run.file });
  const attempt = readDocument(run.file).results.FILTER.attempts.at(-1);
  assert.equal(attempt.outcome, expected);
  return attempt;
}

test('transient target URL must not enter business phase; failure evidence is automatic and redacted', async t => {
  const a = await runScenario(t, '<h1 id="page-identity">Target</h1><input id="filter"><input type="password" value="sensitive-value"><script>setTimeout(()=>{location.hash="dashboard";document.body.innerHTML="Dashboard"},60)</script>', 'ERROR');
  assert.equal(a.actual.failure_phase, 'page-ready');
  assert.equal(a.actual.action_results.length, 1);
  const file = a.evidence.find(f => f.endsWith('.failure.json'));
  assert.ok(file);
  const snapshot = readDocument(path.join(ROOT, file));
  assert.match(snapshot.url, /#dashboard$/);
  assert.ok(snapshot.routes.some(r => r.url.includes('#target')));
  assert.ok(snapshot.dom.includes('Dashboard'));
  assert.ok(!JSON.stringify(snapshot).includes('sensitive-value'));
});

test('page readiness waits for asynchronous landmark then executes business assertion', async t => {
  await runScenario(t, '<script>setTimeout(()=>document.body.innerHTML="<h1 id=page-identity>Target</h1><input id=filter>",160)</script>', 'PASS');
});

test('missing tested control on identified page is a business assertion failure', async t => {
  const a = await runScenario(t, '<h1 id="page-identity">Target</h1>', 'FAIL');
  assert.equal(a.actual.failure_phase, 'business');
});

test('login and permission pages block before any business assertion', async t => {
  for (const destination of ['login', 'forbidden']) {
    const a = await runScenario(t, `<h1>${destination}</h1><script>location.hash='${destination}'</script>`, 'ERROR');
    assert.equal(a.actual.failure_phase, 'page-ready');
    assert.equal(a.actual.action_results.length, 1);
  }
});
