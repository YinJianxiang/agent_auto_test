'use strict';

const { chromium } = require('playwright');
const { measure } = require('./execution-performance');

// Exactly one owner per invocation, even when several cases start concurrently.
// Only the next acquisition can replace a disconnected browser. Never retry a
// callback: it may have already submitted a non-idempotent action.
async function withRunBrowser(work, engine = chromium) {
  let browser;
  let starting;
  let idle;
  async function acquire() {
    if (browser?.isConnected()) return browser;
    if (!starting) {
      starting = measure('browser.start', () => engine.launch({ headless: true }))
        .then(instance => (browser = instance))
        .finally(() => { starting = undefined; });
    }
    return starting;
  }
  // One idle slot, consumed before any asynchronous health check. No live
  // page may ever be leased to two concurrent attempts.
  acquire.take = async key => {
    const previous = idle;
    idle = undefined;
    if (!previous) return;
    const { page, context } = previous;
    if (key && key === previous.key && context.browser() === browser &&
        !page.isClosed() && context.pages().length === 1 && page.url() === previous.url &&
        await page.evaluate(() => {
          if (!document.body || document.readyState === 'loading' ||
              document.querySelector('dialog[open], [aria-modal="true"], input[type=password]') ||
              document.activeElement !== document.body) return false;
          window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
          window.getSelection()?.removeAllRanges();
          return true;
        }).catch(() => false)) return previous;
    await context.close();
  };
  acquire.park = (key, page) => {
    if (idle || !key || !page || page.isClosed()) return false;
    const url = JSON.parse(key)[1];
    if (page.url() !== url) return false;
    idle = { key, page, context: page.context(), url };
    return true;
  };
  try {
    return await work(acquire);
  } finally {
    await starting?.catch(() => {});
    try { await idle?.context.close(); }
    finally { await browser?.close(); }
  }
}

async function closeContexts(contexts) {
  // Closing the context also disposes all additional tabs, listeners and mocks.
  const closed = await Promise.allSettled(Array.from(contexts, async context => context.close()));
  const failed = closed.find(result => result.status === 'rejected');
  if (failed) throw failed.reason;
}

async function navigate(page, target, action, baseURL) {
  const waitUntil = action.waitUntil || 'domcontentloaded';
  const timeout = action.timeout || 30000;
  if (action.reuse_if_current === true && !action.new_page && waitUntil !== 'commit' &&
      /^https?:/.test(page.url()) && page.url() === new URL(target, baseURL).href) {
    await page.waitForLoadState(waitUntil, { timeout });
    return;
  }
  await measure('browser.navigation', () => page.goto(target, { waitUntil, timeout }));
}

function readonlyPageKey(testCase, baseURL) {
  const { actions, metadata } = testCase;
  if (metadata?.reuse_readonly_page !== true || ['read', 'write'].includes(metadata.execution?.mode)) return;
  const [first, ...checks] = actions;
  const actor = first?.actor || 'primary';
  if (first?.action !== 'goto' || first.new_page || first.reuse_if_current !== true ||
      typeof first.url !== 'string' || first.url.includes('${') || actions.some(a => a.created_resource) ||
      !checks.length || !checks.every(a => (a.actor || 'primary') === actor &&
        ['expect-text', 'expect-visible', 'expect-url', 'expect-value'].includes(a.action))) return;
  try {
    const url = new URL(first.url, baseURL);
    if (/^https?:$/.test(url.protocol)) return JSON.stringify([actor, url.href]);
  } catch { /* The regular goto action owns URL validation and evidence. */ }
}

module.exports = { withRunBrowser, closeContexts, navigate, readonlyPageKey };
