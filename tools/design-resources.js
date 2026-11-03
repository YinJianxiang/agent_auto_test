'use strict';
const fs = require('node:fs'), path = require('node:path');
const { ROOT, readDocument, sha256File, hashDefinition } = require('./common');
const text = v => typeof v === 'string' && !!v.trim();
const strings = v => Array.isArray(v) && v.every(text) && new Set(v).size === v.length;
const dataChecks = ['baseline', 'account', 'identity', 'identifiers', 'isolation'];
function definition(resource) { const { verification, ...value } = resource; return hashDefinition(value); }

function resourceIssues(d) {
  const issues = [], rows = d.resources;
  if (!Array.isArray(rows) || !d.resource_review?.reviewer || !text(d.resource_review.reason)) return ['DESIGN_RESOURCE_REVIEW_REQUIRED'];
  if (rows.some(r=>!r || !text(r.id)) || new Set(rows.map(r=>r.id)).size !== rows.length) return ['DESIGN_RESOURCE_IDS_REQUIRED'];
  const seen = new Set();
  for (const r of rows) {
    if (!strings(r.depends_on) || !Array.isArray(r.conditions) || !Array.isArray(r.relationships)) {
      issues.push(`DESIGN_RESOURCE_INCOMPLETE:${r.id}`); seen.add(r.id); continue;
    }
    if (!text(r.description) || !text(r.preparation) || r.status !== 'ready' || !strings(r.depends_on)
      || !text(r.cleanup?.reason) || !['required','not-required'].includes(r.cleanup?.mode)
      || r.cleanup.mode === 'required' && !text(r.cleanup.procedure)
      || !Array.isArray(r.conditions) || !r.conditions.length
      || r.conditions.some(x=>!x || !text(x.id) || !text(x.description) || !Object.hasOwn(x,'expected'))
      || new Set((r.conditions || []).map(x=>x?.id)).size !== r.conditions?.length
      || !r.verification?.file || !/^[a-f0-9]{64}$/.test(r.verification?.sha256 || '')) issues.push(`DESIGN_RESOURCE_INCOMPLETE:${r.id}`);
    if (r.kind === 'business-test-data') {
      const quality = r.data_quality;
      if (quality?.mode !== 'business-like' || !['simulated', 'real'].includes(quality.media_objects)
        || !['selection', 'platform-records', 'media'].includes(quality.validation_layer)
        || quality.media_objects === 'simulated' && quality.validation_layer === 'media'
        || !quality.checks || dataChecks.some(key => !text(quality.checks[key])
          || !r.conditions.some(c => c.id === quality.checks[key] && c.expected === true))
        || new Set(dataChecks.map(key => quality?.checks?.[key])).size !== dataChecks.length) {
        issues.push(`DESIGN_BUSINESS_DATA_QUALITY_REQUIRED:${r.id}`);
      }
    }
    if ((r.depends_on || []).some(id=>!seen.has(id))) issues.push(`DESIGN_RESOURCE_DEPENDENCY_ORDER:${r.id}`);
    if (!Array.isArray(r.relationships) || r.relationships.some(x=>!x || !r.depends_on?.includes(x.resource_id)
      || !text(x.description) || !r.conditions?.some(c=>c.id===x.condition_id))
      || r.depends_on?.some(id=>!r.relationships.some(x=>x.resource_id===id))) issues.push(`DESIGN_RESOURCE_RELATIONSHIP_REQUIRED:${r.id}`);
    seen.add(r.id);
  }
  for (const step of d.steps || []) if (!strings(step.resource_ids) || step.resource_ids.some(id=>!seen.has(id))) issues.push(`DESIGN_STEP_RESOURCES_REQUIRED:${step.step_id}`);
  return issues;
}

// Evidence is local, bounded in time and tied to the exact resource definition.
// No setup SQL/API is executed here, and no data is uploaded to a knowledge store.
function verifyResources(c, { environmentRef, now = Date.now() } = {}) {
  const d = c.test_design;
  if (d?.version !== 2) return { status:'legacy-unassessed', resources:[] };
  const issues = resourceIssues(d);
  if (issues.length) throw Error('RESOURCE_PRECONDITION_FAILED:'+issues.join(';'));
  const checked = [];
  for (const r of d.resources) {
    try {
      const file = fs.realpathSync(require('./output-store').resolve(path.resolve(ROOT,r.verification.file)));
      const roots=['.test-workbench','output'].map(n=>path.join(ROOT,n)).filter(fs.existsSync).map(f=>fs.realpathSync(f));
      const localFile=file=>roots.some(root=>{const relative=path.relative(root,file);return relative&&!relative.startsWith('..')&&!path.isAbsolute(relative);});
      if (!localFile(file)) throw Error('local task evidence required');
      if (sha256File(file) !== r.verification.sha256) throw Error('evidence changed');
      const proof = readDocument(file), checkedAt = Date.parse(proof.checked_at), until = Date.parse(proof.valid_until);
      if (proof.operation !== 'test_resource_verification' || proof.resource_id !== r.id || proof.status !== 'ready'
        || proof.definition_revision !== definition(r) || !text(proof.reviewer) || !text(proof.environment_ref)
        || environmentRef !== undefined && proof.environment_ref !== environmentRef
        || !Number.isFinite(checkedAt) || !Number.isFinite(until) || checkedAt > now || until <= now || until <= checkedAt
        || !Array.isArray(proof.checks) || proof.checks.length !== r.conditions.length
        || new Set(proof.checks.map(x=>x?.condition_id)).size !== r.conditions.length) throw Error('proof identity, environment or validity mismatch');
      const dependencies = Object.fromEntries(r.depends_on.map(id => [id, definition(d.resources.find(row => row.id === id))]));
      if (hashDefinition(proof.dependency_revisions || {}) !== hashDefinition(dependencies)) throw Error('dependency definition changed');
      if (!Array.isArray(proof.source_evidence) || !proof.source_evidence.length) throw Error('observed source evidence required');
      for (const ref of proof.source_evidence) {
        const observed = fs.realpathSync(require('./output-store').resolve(path.resolve(ROOT,ref.file)));
        if (!localFile(observed) || observed === file || sha256File(observed) !== ref.sha256) throw Error('observed source evidence unavailable');
      }
      for (const condition of r.conditions) {
        const result = proof.checks.find(x=>x?.condition_id===condition.id);
        if (!result || result.passed !== true || hashDefinition(result.expected) !== hashDefinition(condition.expected)
          || hashDefinition(result.actual) !== hashDefinition(condition.expected)) throw Error('condition not satisfied');
      }
      checked.push({id:r.id,status:'ready',evidence:{file:r.verification.file,sha256:r.verification.sha256}});
    } catch (error) { throw Error(`RESOURCE_PRECONDITION_FAILED:${r.id}:` + (error.message.startsWith('RUNTIME_READ_') ? error.message : 'local proof missing, changed, expired, wrong environment or unsatisfied')); }
  }
  return {status:'ready',resources:checked,checked_at:new Date(now).toISOString()};
}
module.exports = { resourceIssues, verifyResources, definition };
