'use strict';

const fs = require('node:fs');
const { readDocument, writeDocument, resolveProjectPath, sha256File, hashDefinition } = require('./common');

function resourcePolicy(environment) {
  const policy = environment.business_resources;
  if (!policy || policy.environment !== 'test' || !['cleanup', 'preserve'].includes(policy.mode)
    || !Array.isArray(policy.kinds) || !policy.kinds.length) throw new Error('RESOURCE_POLICY_REQUIRED');
  if (policy.mode === 'cleanup') {
    const file = resolveProjectPath(policy.adapter_file);
    if (!policy.adapter_revision || `sha256:${sha256File(file)}` !== policy.adapter_revision) throw new Error('RESOURCE_ADAPTER_CHANGED');
    const adapter = require(file);
    if (typeof adapter.inspect !== 'function' || typeof adapter.remove !== 'function') throw new Error('RESOURCE_ADAPTER_INVALID');
    return { policy, adapter };
  }
  return { policy, adapter: null };
}

function openResources({ file, owner, environment, recovery = false }) {
  const { policy, adapter } = resourcePolicy(environment);
  if (!owner.run_id || !owner.case_id || !owner.attempt_id) throw new Error('RESOURCE_OWNER_REQUIRED');
  if (!recovery && fs.existsSync(file)) throw new Error('RESOURCE_LEDGER_ALREADY_EXISTS');
  const ledger = recovery ? readDocument(file) : { schema_version: 1, owner, policy_revision: hashDefinition(policy), mode: policy.mode, status: 'ready', resources: [] };
  if (ledger.schema_version !== 1 || hashDefinition(ledger.owner) !== hashDefinition(owner)
    || ledger.policy_revision !== hashDefinition(policy) || !Array.isArray(ledger.resources)
    || ledger.resources.some(item => !policy.kinds.includes(item.kind))) throw new Error('RESOURCE_RECOVERY_MISMATCH');
  const lock = file + '.lock';
  if (recovery && fs.existsSync(lock)) {
    const pid = readDocumentLock(lock);
    let alive = true;
    try { process.kill(pid, 0); } catch (error) { if (error.code === 'ESRCH') alive = false; }
    if (alive) throw new Error('RESOURCE_ACTIVE_PROCESS');
    fs.unlinkSync(lock);
  }
  fs.mkdirSync(require('node:path').dirname(file), { recursive: true });
  const fd = fs.openSync(lock, 'wx'); fs.writeFileSync(fd, JSON.stringify({ pid: process.pid })); fs.closeSync(fd);
  const save = () => writeDocument(file, ledger);
  try { save(); } catch (error) { fs.unlinkSync(lock); throw error; }
  return {
    file, ledger,
    intent(kind, step) {
      if (!policy.kinds.includes(kind)) throw new Error('RESOURCE_KIND_NOT_ALLOWED');
      const item = { kind, step, status: 'creation-uncertain' };
      ledger.resources.push(item); save(); return item;
    },
    created(item, id) {
      if (!ledger.resources.includes(item) || !['string', 'number'].includes(typeof id) || !String(id).trim()
        || (typeof id === 'number' && !Number.isSafeInteger(id))) throw new Error('RESOURCE_CREATED_ID_REQUIRED');
      if (ledger.resources.some(r => r !== item && r.kind === item.kind && String(r.id) === String(id))) throw new Error('RESOURCE_ID_CONFLICT');
      item.id = id; item.status = 'created'; save();
    },
    async finish() {
      try {
      for (const item of [...ledger.resources].reverse()) {
        if (item.status === 'cleaned') continue;
        if (policy.mode === 'preserve') { if (item.status === 'created') item.status = 'preserved'; save(); continue; }
        if (!['created', ...(recovery ? ['deleting', 'cleanup-failed'] : [])].includes(item.status) || item.id === undefined) { ledger.status = 'reconcile-required'; save(); throw new Error('RESOURCE_CREATION_RECONCILIATION_REQUIRED'); }
        const request = { resource: { ...item }, owner: { ...owner }, environment };
        try {
          const before = await adapter.inspect(request);
          if (!before || typeof before.exists !== 'boolean') throw new Error('RESOURCE_INSPECTION_INVALID');
          if (before.exists) {
            if (!before.owner || Object.keys(owner).some(k => before.owner[k] !== owner[k])) throw new Error('RESOURCE_OWNERSHIP_MISMATCH');
            item.status = 'deleting'; save();
            await adapter.remove(request);
            const after = await adapter.inspect(request);
            if (!after || after.exists !== false) throw new Error('RESOURCE_CLEANUP_NOT_VERIFIED');
          }
          item.status = 'cleaned'; save();
        } catch (error) { item.status = 'cleanup-failed'; ledger.status = 'cleanup-failed'; save(); throw new Error('RESOURCE_CLEANUP_FAILED', { cause: error }); }
      }
      ledger.status = policy.mode === 'preserve' ? (ledger.resources.some(r => r.status === 'creation-uncertain') ? 'reconcile-required' : 'preserved') : 'cleaned';
      save(); return { file, status: ledger.status, resources: ledger.resources.map(({ kind, id, status }) => ({ kind, id, status })) };
      } finally { if (fs.existsSync(lock)) fs.unlinkSync(lock); }
    },
  };
}

function readDocumentLock(file) {
  const pid = JSON.parse(fs.readFileSync(file, 'utf8')).pid;
  if (!Number.isSafeInteger(pid) || pid <= 0) throw new Error('RESOURCE_LOCK_INVALID');
  return pid;
}

async function recoverResources(options) {
  return openResources({ ...options, recovery: true }).finish();
}

function resourceSummary(file) {
  const value = readDocument(file);
  return { file, status: value.status, resources: value.resources.map(({ kind, id, status }) => ({ kind, id, status })) };
}

module.exports = { resourcePolicy, openResources, recoverResources, resourceSummary };
