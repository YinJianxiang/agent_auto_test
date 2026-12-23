'use strict';

const { performance } = require('node:perf_hooks');
const { setTimeout: sleep } = require('node:timers/promises');

// Only poll observations. Never retry a click, submission or other mutation.
async function waitForCondition(read, {
  timeout = 15000, interval = 50, stable = 0, message = 'UI_WAIT_TIMEOUT',
  now = () => performance.now(), pause = sleep,
} = {}) {
  if (!Number.isFinite(timeout) || timeout <= 0 || !Number.isFinite(interval) || interval <= 0 ||
      !Number.isFinite(stable) || stable < 0) throw new Error('INVALID_UI_WAIT');
  const deadline = now() + timeout;
  const expired = () => new Error(typeof message === 'function' ? message() : message);
  let since = null;
  while (true) {
    const remaining = Math.ceil(deadline - now());
    if (remaining <= 0) throw expired();
    // Locator.count() and similar reads do not accept a Playwright timeout.
    let timer, matched;
    try {
      matched = await Promise.race([
        read(remaining),
        new Promise((_, reject) => { timer = setTimeout(() => reject(expired()), remaining); }),
      ]);
    } finally { clearTimeout(timer); }
    const time = now();
    if (time > deadline) throw expired();
    if (matched) {
      since ??= time;
      if (time - since >= stable) return;
    } else since = null;
    if (time >= deadline) throw expired();
    await pause(Math.min(interval, deadline - time, matched ? stable - (time - since) : Infinity));
  }
}

module.exports = { waitForCondition };
