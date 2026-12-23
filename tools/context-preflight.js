'use strict';

const { waitForCondition } = require('./ui-wait');

const SAFE_PREFIX_ACTIONS = new Set(['goto', 'goto-system', 'wait', 'screenshot',
  'expect-url', 'expect-visible', 'expect-text']);
const KINDS = new Set(['route', 'text', 'visible', 'fixture']);

function contextIssues(testCase) {
  const metadata = testCase.metadata || {};
  const required = metadata.generated_type === 'business-rule-draft' || metadata.require_context_preflight;
  const checks = metadata.context_requirements;
  const issues = [];
  if (metadata.page_ready || (testCase.actions || []).some(a => a.phase)) {
    issues.push(...require('./navigation-binding').navigationProofIssues(testCase));
    if (metadata.understanding_version === 1 && !metadata.navigation_proof) issues.push('reviewed requirement case requires navigation observation proof');
    const ready = metadata.page_ready;
    const actions = testCase.actions || [];
    if (!ready || !Array.isArray(ready.checks) || !ready.checks.length) return ['page_ready.checks are required for staged execution'];
    const landmarks = ready.checks.filter(c => ['visible', 'text'].includes(c?.kind));
    if (!ready.checks.some(c => c?.kind === 'route') || !landmarks.length) issues.push('page_ready requires route and independent page landmark');
    const businessAssertions = actions.filter(a => a.phase === 'business' && a.action?.startsWith('expect-'));
    if (landmarks.length && landmarks.every(c => businessAssertions.some(a => JSON.stringify(a.selector) === JSON.stringify(c.selector || 'body')))) issues.push('page identity must include a landmark independent of tested assertion selectors');
    for (const key of ['timeout_ms', 'stable_ms']) if (ready[key] !== undefined && (!Number.isInteger(ready[key]) || ready[key] < 1 || ready[key] > 60000)) issues.push(`page_ready.${key} must be 1..60000`);
    if ((ready.stable_ms ?? 500) >= (ready.timeout_ms ?? 10000)) issues.push('page_ready timeout must exceed stability interval');
    const boundary = actions.findIndex(a => a.phase === 'business');
    if (boundary < 1 || actions.some((a, i) => a.phase !== (i < boundary ? 'navigation' : 'business'))) issues.push('actions must have contiguous navigation then business phases');
    if (actions.slice(0, Math.max(0, boundary)).some(a => !['goto', 'goto-system', 'click', 'wait', 'expect-url', 'expect-visible', 'expect-text', 'screenshot'].includes(a.action))) issues.push('navigation contains unsupported operation');
    // Validate check structure through the same contract as legacy context checks.
    issues.push(...contextIssues({ actions: [], metadata: { require_context_preflight: true, context_requirements: ready.checks, preflight_action_count: 0 } }));
    return issues;
  }
  if (!required && checks === undefined) return issues;
  if (!Array.isArray(checks) || !checks.length) return ['context requirements are required'];
  const ids = new Set();
  for (const [index, check] of checks.entries()) {
    const label = `context_requirements[${index}]`;
    if (!check || typeof check !== 'object' || !check.id || ids.has(check.id)) {
      issues.push(`${label} requires a unique id`); continue;
    }
    ids.add(check.id);
    if (!KINDS.has(check.kind)) issues.push(`${label} unsupported kind`);
    if (check.kind === 'route' && (!check.expected || !['equals', 'includes'].includes(check.operator || 'equals'))) issues.push(`${label} requires route expected/operator`);
    if (check.kind === 'text' && !check.expected) issues.push(`${label} requires text expected`);
    if (check.kind === 'visible' && !check.selector) issues.push(`${label} requires selector`);
    if (check.kind === 'fixture' && !check.path) issues.push(`${label} requires fixture path`);
  }
  const usesUi = (testCase.actions || []).some(a => ['click', 'fill', 'press', 'select-option', 'check', 'uncheck', 'download'].includes(a?.action));
  if (usesUi && !checks.some(c => c?.kind === 'route' || c?.kind === 'visible' || c?.kind === 'text')) issues.push('UI case requires a page identity check');
  const count = metadata.preflight_action_count;
  if (!Number.isInteger(count) || count < 0 || count > (testCase.actions || []).length) {
    issues.push('preflight_action_count must identify navigation actions');
  } else {
    (testCase.actions || []).slice(0, count).forEach((action, index) => {
      if (!SAFE_PREFIX_ACTIONS.has(action?.action)) issues.push(`preflight action[${index}] is not safe navigation or observation`);
    });
  }
  return issues;
}

function getPath(value, dotted) {
  return String(dotted).split('.').reduce((current, key) => current?.[key], value);
}

async function verifyContext(page, checks, fixtureValues = {}, budget = Infinity) {
  const deadline = performance.now() + budget;
  const failures = [];
  for (const check of checks || []) {
    const remaining = Math.ceil(deadline - performance.now());
    if (remaining <= 0) return [...failures, `${check.id}: check timed out`];
    if (check.kind === 'route') {
      const actual = new URL(page.url()).pathname + new URL(page.url()).hash;
      const expected = String(check.expected);
      if ((check.operator || 'equals') === 'equals' ? actual !== expected : !actual.includes(expected)) failures.push(`${check.id}: route mismatch`);
    } else if (check.kind === 'text') {
      const actual = await page.locator(check.selector || 'body').innerText({ timeout: Math.min(200, remaining) }).catch(() => '');
      if (!actual.includes(String(check.expected))) failures.push(`${check.id}: text missing`);
    } else if (check.kind === 'visible') {
      if (!await page.locator(check.selector).isVisible().catch(() => false)) failures.push(`${check.id}: element not visible`);
    } else if (check.kind === 'fixture') {
      const actual = getPath(fixtureValues, check.path);
      if (actual === undefined || actual === null || (check.expected !== undefined && actual !== check.expected)) failures.push(`${check.id}: fixture missing or mismatched`);
    }
  }
  return failures;
}

module.exports = { contextIssues, verifyContext };

function contextBoundary(testCase) {
  const actions = testCase.actions || [];
  if (testCase.metadata?.page_ready) return actions.findIndex(a => a.phase === 'business');
  if (!testCase.metadata?.context_requirements) return null;
  // Legacy files must check identity before a tested control assertion, even if
  // the old prefix count incorrectly included that assertion.
  const count = testCase.metadata.preflight_action_count;
  const firstCheck = actions.slice(0, count).findIndex(a => a.action.startsWith('expect-') && a.action !== 'expect-url');
  return firstCheck < 0 ? count : firstCheck;
}

async function waitForPageReady(page, ready, values = {}) {
  let identity = page.url(), failures = [];
  await waitForCondition(async remaining => {
    const before = page.url();
    failures = await verifyContext(page, ready.checks, values, remaining);
    const after = page.url();
    const unchanged = before === identity && before === after;
    identity = after;
    return unchanged && !failures.length;
  }, {
    timeout: ready.timeout_ms ?? 10000, stable: ready.stable_ms ?? 500,
    message: () => `CONTEXT_PRECONDITION_FAILED: ${failures.join('; ') || 'page identity did not remain stable'}`,
  });
}

module.exports.contextBoundary = contextBoundary;
module.exports.waitForPageReady = waitForPageReady;
