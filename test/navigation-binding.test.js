'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), os = require('node:os');
const { writeDocument, sha256File } = require('../tools/common');
const { bindNavigation, navigationProofIssues } = require('../tools/navigation-binding');
const { contextIssues, contextBoundary } = require('../tools/context-preflight');

test('observed navigation is frozen; replacing menu clicks with direct route or editing proof is rejected', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nav-proof-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const dom = path.join(dir, 'dom.json'), file = path.join(dir, 'observation.json');
  writeDocument(dom, { url: 'https://example.test/#list', activeMenu: 'Create' });
  const actions = [{ action: 'goto', url: 'https://example.test/' }, { action: 'click', selector: '#menu' }];
  const checks = [{ id: 'url', kind: 'route', expected: '/#list' }, { id: 'identity', kind: 'visible', selector: '#list-page' }];
  writeDocument(file, { actions, checks, evidence: [{ file: dom, sha256: sha256File(dom) }], review: { reviewer: 'tester', reason: 'Observed menu sequence' } });
  const nav = { actions, page_ready: { checks }, observation: { file, sha256: sha256File(file) } };
  const bound = bindNavigation(nav, [{ action: 'expect-visible', selector: '#filter' }]);
  const c = { actions: bound.actions, metadata: { page_ready: bound.page_ready, navigation_proof: bound.navigation_proof } };
  assert.deepEqual(contextIssues(c), []);
  assert.equal(contextBoundary(c), 2);
  c.actions[0].url = 'https://example.test/#list';
  assert.match(navigationProofIssues(c).join(), /NAVIGATION_ACTIONS_CHANGED/);
  assert.throws(() => bindNavigation({ ...nav, actions: [actions[0]] }, []), /OBSERVATION_MISMATCH/);
  writeDocument(dom, { changed: true });
  assert.match(navigationProofIssues(c).join(), /NAVIGATION_EVIDENCE_STALE/);
});

test('staged execution rejects route-only identities, phase reversals and inconsistent wait intervals', () => {
  const c = { actions: [{ action: 'goto', url: '/', phase: 'navigation' }, { action: 'click', selector: '#go', phase: 'business' }],
    metadata: { page_ready: { checks: [{ id: 'url', kind: 'route', expected: '/' }] } } };
  assert.match(contextIssues(c).join(), /independent page landmark/);
  c.metadata.page_ready.checks.push({ id: 'identity', kind: 'visible', selector: '#page' });
  c.actions.push({ action: 'goto', url: '/', phase: 'navigation' });
  assert.match(contextIssues(c).join(), /contiguous/);
  c.actions.pop(); c.metadata.page_ready.timeout_ms = 100; c.metadata.page_ready.stable_ms = 200;
  assert.match(contextIssues(c).join(), /timeout must exceed/);
  delete c.metadata.page_ready.timeout_ms; delete c.metadata.page_ready.stable_ms;
  c.actions[1] = { action: 'expect-visible', selector: '#page', phase: 'business' };
  assert.match(contextIssues(c).join(), /independent of tested/);
});

test('legacy prefix cannot postpone identity checking until after tested element assertion', () => {
  assert.equal(contextBoundary({ actions: [{ action: 'goto' }, { action: 'expect-url' }, { action: 'expect-visible' }],
    metadata: { context_requirements: [], preflight_action_count: 3 } }), 2);
});
