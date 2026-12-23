'use strict';
const { actionCapabilities } = require('./action-contract');

function list(values) {
  if (!Array.isArray(values) || values.some(v => typeof v !== 'string' || !v || v !== v.trim())) {
    throw Error('INVALID_BATCH_KEYS');
  }
  return values;
}

// No inferred independence from an empty capability list: navigation and custom
// actions may have business side effects. Scheduling declarations are revision-bound.
function describe(c, shared) {
  const spec = c.metadata?.execution || {};
  const deps = list(spec.depends_on ?? []);
  const resources = list(spec.resources ?? []).map(key => key.normalize('NFKC').toLowerCase());
  const mode = spec.mode ?? 'serial';
  if (!['serial','read','write'].includes(mode)) throw Error('INVALID_BATCH_MODE');
  if (mode === 'read' && (actionCapabilities(c.actions).some(k => !['db-read','file-read','permission-check'].includes(k)) ||
      c.actions.some(a => !/^(goto(-system)?|expect-[\w-]+|wait(-for-state)?|screenshot|db-query|assert-data|api-request)$/.test(a.action)))) {
    throw Error(`BATCH_READ_NOT_SAFE: ${c.case_id}`);
  }
  const parallel = !shared && (mode === 'read' || (mode === 'write' && spec.isolated === true && resources.length > 0));
  return { c, deps, resources, parallel };
}

function planBatch(cases, { concurrency = 2, shared = false } = {}) {
  if (!Number.isInteger(concurrency) || concurrency < 1 || concurrency > 8) throw Error('INVALID_CONCURRENCY');
  const pending = new Map();
  for (const c of cases) {
    if (pending.has(c.case_id)) throw Error('DUPLICATE_BATCH_CASE');
    pending.set(c.case_id, describe(c, shared));
  }
  for (const {deps} of pending.values()) for (const dep of deps) {
    if (!pending.has(dep)) throw Error(`MISSING_BATCH_DEPENDENCY: ${dep}`);
  }
  const waves = [];
  while (pending.size) {
    const wave = [], locked = new Set();
    for (const entry of pending.values()) {
      if (entry.deps.some(dep => pending.has(dep))) continue;
      if (wave.length && (!entry.parallel || entry.resources.some(key => locked.has(key)))) break;
      wave.push(entry);
      for (const key of entry.resources) locked.add(key);
      if (!entry.parallel || wave.length === concurrency) break;
    }
    if (!wave.length) throw Error('CYCLIC_BATCH_DEPENDENCY');
    for (const {c} of wave) pending.delete(c.case_id);
    waves.push(wave);
  }
  return waves;
}

async function executeBatchPlan(waves, execute, blocked) {
  const results = new Map();
  for (const wave of waves) {
    // A rejected worker must never race fixture cleanup or browser disposal.
    const settled = await Promise.allSettled(wave.map(async ({c, deps}) => {
      const failed = deps.filter(dep => results.get(dep)?.outcome !== 'PASS');
      results.set(c.case_id, await (failed.length ? blocked(c, failed) : execute(c)));
    }));
    const rejection = settled.find(r => r.status === 'rejected');
    if (rejection) throw rejection.reason;
  }
  return results;
}

module.exports = { planBatch, executeBatchPlan };
