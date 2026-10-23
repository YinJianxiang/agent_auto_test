'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');
const { ROOT, writeDocument, sha256File, readDocument } = require('../tools/common');
const { performAction, actionValidationIssues } = require('../tools/playwright-runner');
const { waitForState } = require('../tools/state-wait');
const { resolveControl } = require('../tools/page-controls');
const { locatorFor } = require('../tools/business-actions');
const { openResources, recoverResources } = require('../tools/business-resources');

const base = fs.mkdtempSync(path.join(ROOT, '.test-workbench', 'page-data-reliability-'));
test.after(() => { const rel = path.relative(path.join(ROOT, '.test-workbench'), base); if (!rel.startsWith('..') && !path.isAbsolute(rel)) fs.rmSync(base, { recursive: true, force: true }); });
const owner = { run_id: 'run-one', case_id: 'case-one', attempt_id: 'attempt-one' };

function setupAdapter(name, body) {
  const file = path.join(base, `${name}.cjs`);
  fs.writeFileSync(file, body);
  return { business_resources: { environment: 'test', mode: 'cleanup', kinds: ['batch'], adapter_file: path.relative(ROOT, file), adapter_revision: `sha256:${sha256File(file)}` } };
}

test('bounded polling waits through creation, distinguishes terminal failure, timeout and unknown states', async () => {
  let t = 0, n = 0;
  const clock = { now: () => t, sleep: async ms => { t += ms; } };
  const action = { selector: '#status', success: ['ready'], pending: ['creating'], failure: ['failed'], timeout: 300000, interval_ms: 30000 };
  const result = await waitForState(async () => ++n === 3 ? 'ready' : 'creating', action, clock);
  assert.equal(result.elapsed_ms, 60000);
  await assert.rejects(waitForState(async () => 'failed', action, clock), /terminal task failure/);
  await assert.rejects(waitForState(async () => 'unknown', action, clock), /UNKNOWN_STATE/);
  await assert.rejects(waitForState(async () => 'creating', action, clock), /TIMEOUT/);
  assert.equal(t, 360000);
  assert.match(actionValidationIssues([{ action: 'wait-for-state', ...action, timeout: 300001 }]).join(' '), /1..300000/);
  assert.match(actionValidationIssues([{ action: 'wait-for-state', ...action, pending: ['ready'] }]).join(' '), /disjoint/);
});

test('real browser: versioned field binding, reviewed fallback, ambiguity, iframe and delayed state', async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage();
    await page.setContent('<input data-testid="budget"><button>submit</button><button>submit</button><div id="state">creating</div><iframe srcdoc="&lt;input data-testid=inner&gt;"></iframe>');
    const catalog = path.join(base, 'controls.json');
    const definition = { schema_version: 1, page: { url: 'about:blank' }, controls: { budget: { type: 'number', selector: { testid: 'old-budget' }, alternatives: [
      { selector: { testid: 'budget' }, review: { reviewer: 'test', reason: 'same business field' } },
    ] }, submit: { type: 'button', selector: { role: 'button', name: 'submit', exact: true } } } };
    writeDocument(catalog, definition);
    const ref = field => ({ catalog: path.relative(ROOT, catalog), field, revision: `sha256:${sha256File(catalog)}` });
    const result = await performAction(page, { action: 'fill', selector: ref('budget'), value: '300' }, { values: {} });
    assert.equal(await page.getByTestId('budget').inputValue(), '300');
    assert.equal(result.control_binding.candidate_index, 1);
    await assert.rejects(resolveControl(page, { action: 'click', selector: ref('submit') }, locatorFor), /AMBIGUOUS/);
    await performAction(page, { action: 'fill', selector: { frame: 'iframe', testid: 'inner' }, value: 'inside' }, { values: {} });
    assert.equal(await page.frameLocator('iframe').getByTestId('inner').inputValue(), 'inside');
    await page.evaluate(() => setTimeout(() => { document.querySelector('#state').textContent = 'ready'; }, 50));
    assert.equal((await performAction(page, { action: 'wait-for-state', selector: '#state', success: ['ready'], pending: ['creating'], timeout: 2000, interval_ms: 10 }, { values: {} })).type, 'wait-for-state');
    definition.page.url = 'https://other.invalid/'; writeDocument(catalog, definition);
    await assert.rejects(resolveControl(page, { selector: ref('budget') }, locatorFor), /PAGE_MISMATCH/);
    const stale = ref('budget'); definition.controls.budget.type = 'text'; writeDocument(catalog, definition);
    assert.match(actionValidationIssues([{ action: 'fill', selector: stale, value: '300' }]).join(' '), /CATALOG_CHANGED/);
  } finally { await browser.close(); }
});

test('cleanup checks ownership before deletion and verifies absence afterwards', async () => {
  const environment = setupAdapter('good', `let exists=true; module.exports={inspect:async({owner})=>({exists,owner}),remove:async()=>{exists=false}};`);
  const file = path.join(base, 'good-ledger.json');
  const session = openResources({ file, owner, environment });
  const item = session.intent('batch', 1); session.created(item, 'batch-1');
  const result = await session.finish();
  assert.equal(result.status, 'cleaned'); assert.equal(readDocument(file).resources[0].id, 'batch-1');
  const badEnv = setupAdapter('wrong-owner', `module.exports={inspect:async()=>({exists:true,owner:{run_id:'another-run'}}),remove:async()=>{throw Error('must not delete')}};`);
  const bad = openResources({ file: path.join(base, 'bad-ledger.json'), owner, environment: badEnv });
  bad.created(bad.intent('batch', 0), 'existing-id');
  await assert.rejects(bad.finish(), error => error.cause?.message === 'RESOURCE_OWNERSHIP_MISMATCH');
  assert.equal(bad.ledger.status, 'cleanup-failed');
});

test('uncertain creations, nondeleted resources and stale adapters never count as cleaned', async () => {
  const environment = setupAdapter('not-deleted', `module.exports={inspect:async({owner})=>({exists:true,owner}),remove:async()=>{}};`);
  const session = openResources({ file: path.join(base, 'not-deleted.json'), owner, environment });
  session.created(session.intent('batch', 0), 'batch-2');
  await assert.rejects(session.finish(), error => error.cause?.message === 'RESOURCE_CLEANUP_NOT_VERIFIED');
  const uncertain = openResources({ file: path.join(base, 'uncertain.json'), owner, environment });
  uncertain.intent('batch', 0);
  await assert.rejects(uncertain.finish(), /RECONCILIATION_REQUIRED/);
  assert.equal(uncertain.ledger.status, 'reconcile-required');
  fs.appendFileSync(path.resolve(ROOT, environment.business_resources.adapter_file), '\n// changed');
  assert.throws(() => openResources({ file: path.join(base, 'stale.json'), owner, environment }), /ADAPTER_CHANGED/);
});

test('explicit recovery is idempotent and never recovers a live writer', async () => {
  const environment = setupAdapter('recoverable', `let exists=true, fail=true; module.exports={inspect:async({owner})=>({exists,owner}),remove:async()=>{if(fail){fail=false;throw Error('disconnect')}exists=false}};`);
  const file = path.join(base, 'recoverable.json');
  const session = openResources({ file, owner, environment });
  session.created(session.intent('batch', 0), 'recover-me');
  await assert.rejects(recoverResources({ file, owner, environment }), /ACTIVE_PROCESS/);
  await assert.rejects(session.finish(), /CLEANUP_FAILED/);
  assert.equal((await recoverResources({ file, owner, environment })).status, 'cleaned');
  assert.equal((await recoverResources({ file, owner, environment })).status, 'cleaned');
  await assert.rejects(recoverResources({ file, owner: { ...owner, run_id: 'wrong' }, environment }), /RECOVERY_MISMATCH/);
});

test('tenant fixture constraints reject cross-tenant rows before connecting', () => {
  const { fixtureConfig } = require('./helpers/fixture-database');
  const { fixturePlan } = require('../tools/data-fixtures');
  const config = fixtureConfig();
  Object.assign(config.environment.fixture_policy.tables.customer, { tenant_column: 'tenant_id', tenant_value: 'tenant-one' });
  assert.throws(() => fixturePlan(config.task, config.environment), /TENANT_MISMATCH/);
  config.task.data_fixtures[0].rows[0].tenant_id = 'tenant-two';
  assert.throws(() => fixturePlan(config.task, config.environment), /TENANT_MISMATCH/);
  config.task.data_fixtures[0].rows[0].tenant_id = 'tenant-one';
  assert.ok(fixturePlan(config.task, config.environment));
});

test('preserve policy records leftovers and refuses a forbidden resource kind', async () => {
  const environment = { business_resources: { environment: 'test', mode: 'preserve', kinds: ['batch'] } };
  const session = openResources({ file: path.join(base, 'preserved.json'), owner, environment });
  assert.throws(() => session.intent('media-project', 0), /NOT_ALLOWED/);
  session.created(session.intent('batch', 0), 'keep-me');
  assert.equal((await session.finish()).resources[0].status, 'preserved');
});

test('creation is recorded before response assertions; no blind retry after a network error', async () => {
  const environment = { business_resources: { environment: 'test', mode: 'preserve', kinds: ['batch'] } };
  const resources = openResources({ file: path.join(base, 'assertion-failed.json'), owner, environment });
  let requests = 0;
  const context = { values: {}, resources, stepIndex: 0, browserContext: { request: { fetch: async () => {
    requests++; return { status: () => 201, ok: () => true, headers: () => ({}), text: async () => '{"id":"batch-3"}' };
  } } } };
  const action = { action: 'api-request', method: 'POST', url: '/batches', created_resource: { kind: 'batch', id_path: 'id' }, expect: { status: 200 } };
  await assert.rejects(performAction({}, action, context), /ASSERTION_FAILED/);
  assert.equal(resources.ledger.resources[0].id, 'batch-3'); assert.equal(requests, 1);
  context.browserContext.request.fetch = async () => { requests++; throw Error('NETWORK'); };
  await assert.rejects(performAction({}, action, context), /NETWORK/);
  assert.equal(requests, 2); assert.equal(resources.ledger.resources[1].status, 'creation-uncertain');
});
