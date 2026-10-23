'use strict';

function waitIssues(action) {
  const issues = [];
  if (!action.selector) issues.push('wait-for-state.selector is required');
  for (const key of ['success', 'pending']) if (!Array.isArray(action[key]) || !action[key].length || action[key].some(v => typeof v !== 'string')) issues.push(`wait-for-state.${key} must be nonempty strings`);
  if (action.failure !== undefined && (!Array.isArray(action.failure) || action.failure.some(v => typeof v !== 'string'))) issues.push('wait-for-state.failure must be strings');
  const groups = ['success', 'pending', 'failure'].flatMap(k => Array.isArray(action[k]) ? action[k] : []);
  if (new Set(groups).size !== groups.length) issues.push('wait-for-state states must be disjoint');
  if (!Number.isInteger(action.timeout ?? 300000) || (action.timeout ?? 300000) < 1 || (action.timeout ?? 300000) > 300000) issues.push('wait-for-state.timeout must be 1..300000');
  if (!Number.isInteger(action.interval_ms ?? 1000) || (action.interval_ms ?? 1000) < 1 || (action.interval_ms ?? 1000) > 30000) issues.push('wait-for-state.interval_ms must be 1..30000');
  if (action.attribute !== undefined && typeof action.attribute !== 'string') issues.push('wait-for-state.attribute must be a string');
  return issues;
}

async function waitForState(read, action, { now = Date.now, sleep = ms => new Promise(resolve => setTimeout(resolve, ms)) } = {}) {
  const issues = waitIssues(action);
  if (issues.length) throw new Error(`INVALID_STATE_WAIT: ${issues.join('; ')}`);
  const start = now(), deadline = start + (action.timeout ?? 300000), observations = [];
  while (true) {
    const remaining = deadline - now();
    if (remaining <= 0) throw Object.assign(new Error('STATE_WAIT_TIMEOUT'), { observations });
    const state = String(await read(remaining)).trim();
    observations.push({ elapsed_ms: now() - start, state });
    if (observations.length > 100) observations.splice(0, 1);
    if (now() > deadline) throw Object.assign(new Error('STATE_WAIT_TIMEOUT'), { observations });
    if (action.success.includes(state)) return { type: 'wait-for-state', elapsed_ms: now() - start, observations };
    if ((action.failure || []).includes(state)) throw Object.assign(new Error('ASSERTION_FAILED: terminal task failure'), { observations });
    if (!action.pending.includes(state)) throw Object.assign(new Error('STATE_WAIT_UNKNOWN_STATE'), { observations });
    await sleep(Math.min(action.interval_ms ?? 1000, Math.max(0, deadline - now())));
  }
}

module.exports = { waitIssues, waitForState };
