'use strict';

const path = require('node:path');
const { ROOT, parseDocument, sha256Bytes, hashDefinition } = require('./common');
const { loadCollection } = require('./project-assets');

function validDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(value + 'T00:00:00Z');
  return !Number.isNaN(date.valueOf()) && date.toISOString().slice(0, 10) === value;
}

// Expand once during generation. The runner continues to consume frozen actions.
function verifiedActions(flow, documents) {
  const proof = flow.proof || {};
  function verified(ref) {
    if (!ref?.file || !ref.sha256) throw Error('stale-flow-evidence');
    const file = require('./output-store').resolve(path.resolve(ROOT, ref.file));
    const key = JSON.stringify([file, ref.sha256]);
    if (!documents.has(key)) {
      const bytes = require('node:fs').readFileSync(file);
      if (sha256Bytes(bytes) !== ref.sha256) throw Error('stale-flow-evidence');
      documents.set(key, parseDocument(file, bytes.toString('utf8').replace(/^\uFEFF/, '')));
    }
    return documents.get(key);
  }
  const source = verified(proof.source);
  const run = verified(proof.run);
  const cases = (source.cases || []).filter(c => c.case_id === proof.case_id);
  const attempt = run.results?.[proof.case_id]?.attempts?.at(-1);
  if (cases.length !== 1 || run.case_source_revision !== 'sha256:' + proof.source.sha256
      || run.status !== 'completed' || run.summary?.outcome !== 'PASS'
      || !run.summary?.all_finished || !['cleaned', 'not-required'].includes(run.summary?.cleanup_status)
      || attempt?.outcome !== 'PASS' || attempt?.evidence_mode !== 'live' || !attempt.completed_at) {
    throw new Error('unverified-flow-evidence');
  }
  if (!Array.isArray(flow.action_indexes) || !flow.action_indexes.length
      || flow.action_indexes.some((n, i, a) => !Number.isInteger(n) || n < 0 || (i && n <= a[i - 1]) || !cases[0].actions?.[n])) {
    throw new Error('invalid-flow-action-index');
  }
  return flow.action_indexes.map(n => structuredClone(cases[0].actions[n]));
}

function expandFlow(flow, params) {
  return expand(flow, params, new Map());
}

function expand(flow, params, documents) {
  const actions = verifiedActions(flow, documents);
  const definitions = flow.parameters || {};
  if (Object.keys(params).some(key => !Object.hasOwn(definitions, key))) throw new Error('unknown-flow-parameter');
  for (const [name, definition] of Object.entries(definitions)) {
    const value = params[name];
    if (value === undefined || value === null || value === ''
        || (definition.type === 'string' && (typeof value !== 'string' || !value.trim()))
        || (definition.type === 'date-range' && (!Array.isArray(value) || value.length !== 2
          || value.some(v => !validDate(v)) || value[0] > value[1]))
        || !['string', 'date-range'].includes(definition.type)) throw new Error('missing-or-invalid-flow-parameter:' + name);
    for (const binding of definition.bindings || []) {
      const action = actions[binding.action_index];
      if (!action || !['value', 'search', 'option'].includes(binding.field) || !Object.hasOwn(action, binding.field)) {
        throw new Error('invalid-flow-parameter-binding');
      }
      action[binding.field] = structuredClone(value);
    }
  }
  const steps = (flow.steps || []).map(step => step.replace(/\{\{([\w-]+)\}\}/g, (_, key) => {
    if (!Object.hasOwn(params, key)) throw new Error('missing-flow-step-parameter:' + key);
    return Array.isArray(params[key]) ? params[key].join(' 至 ') : String(params[key]);
  }));
  if (!steps.length) throw new Error('missing-flow-steps');
  return { actions, steps };
}

function attachReusableFlows(cases, source, libraryFile, targetSystem) {
  const library = loadCollection(libraryFile, 'flows');
  if (!Array.isArray(library.flows)) throw new Error('FLOW_LIBRARY_REQUIRED');
  const revision = hashDefinition(library);
  const documents = new Map(); // one immutable evidence snapshot per generation
  return cases.map(c => {
    const ref = c.metadata?.flow_ref || source.metadata?.flow_ref;
    if (!ref) return c;
    // Re-generation must not erase the independent-assertion requirement on frozen actions.
    if ((c.steps?.length || c.actions?.length) && c.metadata?.flow_binding?.status === 'expanded') return c;
    const binding = { flow_id: ref.id, library_file: libraryFile, library_revision: revision,
      status: 'unresolved', role: 'operations-only' };
    const result = { ...c, metadata: { ...c.metadata, flow_binding: binding } };
    if (c.steps?.length || c.actions?.length) {
      binding.status = 'existing-content-preserved';
      return result;
    }
    const system = c.metadata?.target_system || targetSystem;
    const matches = library.flows.filter(f => f.id === ref.id && f.system === system);
    if (!system || ['unknown', 'cross-system'].includes(system)) binding.status = 'unknown-system';
    else if (matches.length !== 1) binding.status = matches.length ? 'ambiguous-flow' : 'flow-not-found';
    else {
      try {
        const expanded = expand(matches[0], ref.params || {}, documents);
        Object.assign(result, expanded);
        result.preconditions = [...new Set([...(c.preconditions || []), ...(matches[0].preconditions || [])])];
        Object.assign(binding, { status: 'expanded', action_count: expanded.actions.length,
          proof: matches[0].proof, parameters: ref.params || {},
          note: '操作已补齐；仍需独立业务断言和测试数据，新组合尚未执行验证。' });
        result.metadata.required_assets = [...new Set([
          ...(c.metadata?.required_assets || []).filter(a => a !== 'action binding'),
          'verified test data', 'business assertion binding',
        ])];
      } catch (error) {
        binding.status = 'unavailable';
        binding.reason = /^ENOENT/.test(error.message) ? 'missing-flow-evidence' : error.message;
      }
    }
    return result;
  });
}

module.exports = { attachReusableFlows, expandFlow };
