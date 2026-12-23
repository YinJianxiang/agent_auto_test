'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { ROOT, sha256File, hashDefinition } = require('./common');
const sourcePath=(base,ref)=>require('./common').artifactPath(ref,base);

// A reviewer (including an AI reviewer) supplies meaning. This module verifies
// provenance and completeness; matching a quotation cannot establish semantics.
function evidence(ref, baseDir = ROOT) {
  if (!ref || !ref.file || /^[a-z]+:\/\//i.test(ref.file)) return { issue: 'LOCAL_SOURCE_REQUIRED' };
  const file = sourcePath(baseDir, ref.file);
  if (!fs.existsSync(file) || !fs.statSync(file).isFile()) return { issue: `SOURCE_MISSING: ${ref.file}` };
  const sha256 = sha256File(file);
  if (ref.sha256 && ref.sha256.replace(/^sha256:/, '') !== sha256) return { issue: `SOURCE_CHANGED: ${ref.file}` };
  const pin = { file, sha256 };
  if (!Number.isInteger(ref.line) || ref.line < 1 || !ref.quote?.trim()) return { pin, issue: `SOURCE_LOCATION_REQUIRED: ${ref.file}` };
  const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/);
  const end = ref.end_line ?? ref.line;
  if (!Number.isInteger(end) || end < ref.line || end > lines.length
    || !lines.slice(ref.line - 1, end).join('\n').includes(ref.quote)) return { pin, issue: `SOURCE_QUOTE_MISMATCH: ${ref.file}:${ref.line}` };
  return { pin, ref: { ...ref, file, end_line: end, sha256 } };
}

function compileRequirementContract(catalog, options = {}) {
  if (!Array.isArray(catalog.rules) || !catalog.rules.length) throw new Error('REQUIREMENT_RULES_REQUIRED');
  const baseDir = options.baseDir || ROOT;
  if (catalog.understanding_version === 1) {
    for (const field of ['open_questions', 'review_items']) if (catalog[field] !== undefined && !Array.isArray(catalog[field])) throw Error(`INVALID_UNDERSTANDING_FIELD:${field}`);
  }
  const ids = new Set();
  const pins = new Map();
  if (options.catalogFile) {
    const file = require('./output-store').resolve(options.catalogFile);
    pins.set(file, {file, sha256:sha256File(file)});
  }
  const rules = catalog.rules.map(rule => {
    if (!rule?.id || ids.has(rule.id) || !rule.module || !rule.expected?.trim()) throw new Error('INVALID_REQUIREMENT_RULES');
    for (const field of ['evidence_refs', 'preconditions', 'inputs', 'uncertainties', 'depends_on', 'required_reviews']) {
      if (rule[field] !== undefined && !Array.isArray(rule[field])) throw new Error(`INVALID_RULE_FIELD: ${rule.id}.${field}`);
    }
    ids.add(rule.id);
    const checks = (rule.evidence_refs || []).map(ref => evidence(ref, baseDir));
    checks.forEach(check => { if (check.pin) pins.set(check.pin.file, check.pin); });
    const issues = checks.flatMap(check => check.issue ? [check.issue] : []);
    if (!checks.length) issues.push('RULE_SOURCE_REQUIRED');
    if (!Array.isArray(rule.preconditions)) issues.push('PRECONDITIONS_NOT_REVIEWED');
    if (!Array.isArray(rule.inputs)) issues.push('INPUTS_NOT_REVIEWED');
    const uncertainties = [...(rule.uncertainties || []), ...(rule.assumption ? [rule.assumption] : []), ...(rule.blocked_reason ? [rule.blocked_reason] : [])];
    if (uncertainties.length) issues.push('UNRESOLVED_RULE');
    if (rule.review?.status !== 'confirmed' || !rule.review.reviewer || !rule.review.reason) issues.push('RULE_REVIEW_REQUIRED');
    if (catalog.understanding_version === 1) {
      if (rule.review?.confirmation_refs !== undefined && !Array.isArray(rule.review.confirmation_refs)) throw Error(`INVALID_RULE_FIELD:${rule.id}.confirmation_refs`);
      const review = require('./requirement-understanding').ruleUnderstandingIssues(rule, catalog, baseDir);
      issues.push(...review.issues);
      review.pins.forEach(pin => pins.set(pin.file, pin));
    }
    return { id: rule.id, module: rule.module, layer: rule.layer || (options.flowModules?.includes(rule.module) ? 'flow' : 'module'), expected: rule.expected,
      ...(catalog.understanding_version === 1 ? { scope: rule.scope, origin: rule.origin,
        definition_revision: require('./requirement-understanding').ruleRevision(rule) } : {}),
      preconditions: rule.preconditions || [], inputs: rule.inputs || [], uncertainties,
      evidence_refs: checks.flatMap(check => check.ref ? [check.ref] : []), review: rule.review || null,
      issues, status: issues.length ? 'needs-review' : 'confirmed' };
  });
  if (catalog.understanding_version === 1) {
    for (let pass = 0; pass < rules.length; pass++) {
      let changed = false;
      for (const rule of rules) for (const id of catalog.rules.find(r => r.id === rule.id).depends_on || []) {
        if (rules.find(r => r.id === id)?.status !== 'confirmed' && !rule.issues.includes(`DEPENDENCY_NOT_REVIEWED:${id}`)) {
          rule.issues.push(`DEPENDENCY_NOT_REVIEWED:${id}`); rule.status = 'needs-review'; changed = true;
        }
      }
      if (!changed) break;
    }
  }
  const documents = (catalog.documents || []).map(document => {
    const file = sourcePath(baseDir, document.file);
    if (!fs.existsSync(file)) return { file, issues: ['SOURCE_MISSING'], uncovered_lines: [] };
    const pin = { file, sha256: sha256File(file) }; pins.set(file, pin);
    const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/);
    const refs = rules.flatMap(rule => rule.evidence_refs).filter(ref => ref.file === file);
    const contexts = (document.context || []).filter(ref => ref.reviewer && ref.reason
      && Number.isInteger(ref.line) && Number.isInteger(ref.end_line) && ref.line > 0 && ref.end_line >= ref.line && ref.end_line <= lines.length);
    const uncovered = lines.flatMap((line, index) => line.trim() && ![...refs, ...contexts].some(ref => index + 1 >= ref.line && index + 1 <= ref.end_line) ? [index + 1] : []);
    // Links and images stay visible until an explicit local evidence review exists.
    const links = [...lines.join('\n').matchAll(/!?\[[^\]]*\]\(([^\s)]+)(?:[^)]*)\)/g)].map(match => match[1]);
    const unresolved = [...new Set(links)].filter(url => !(document.links || []).some(link => {
      if (link.url !== url || link.status !== 'reviewed' || !link.reviewer || !link.reason || !link.file) return false;
      const target = sourcePath(baseDir, link.file);
      if (!fs.existsSync(target) || !fs.statSync(target).isFile()) return false;
      pins.set(target, { file: target, sha256: sha256File(target) }); return true;
    }));
    return { ...pin, uncovered_lines: uncovered, unresolved_links: unresolved,
      issues: [...(uncovered.length ? ['UNCOVERED_SOURCE_LINES'] : []), ...(unresolved.length ? ['UNREVIEWED_LINKS_OR_IMAGES'] : []),
        ...(catalog.understanding_version === 1 && document.sha256 !== pin.sha256 ? ['SOURCE_INVENTORY_CHANGED'] : []),
        ...(catalog.understanding_version === 1 && (document.truncated || document.acquisition_status === 'PARTIAL') ? ['INCOMPLETE_SOURCE'] : [])] };
  });
  const unlistedSources = rules.flatMap(rule => rule.evidence_refs).filter(ref => !documents.some(document => document.file === ref.file)).map(ref => ref.file);
  const packetIssues = [];
  if (catalog.understanding_version === 1 && catalog.source_packet) {
    const packet = sourcePath(baseDir, catalog.source_packet.file);
    if (!fs.existsSync(packet) || sha256File(packet) !== catalog.source_packet.sha256) packetIssues.push('SOURCE_PACKET_CHANGED');
    else {
      pins.set(packet, { file: packet, sha256: sha256File(packet) });
      if (JSON.parse(fs.readFileSync(packet, 'utf8')).status !== 'READY_FOR_CODEX') packetIssues.push('SOURCE_ACQUISITION_INCOMPLETE');
    }
  }
  const understandingComplete = catalog.understanding_version !== 1 || !packetIssues.length && require('./requirement-understanding').dimensions.every(name =>
    ['reviewed', 'not-applicable'].includes(catalog.assessment?.[name]?.status) && catalog.assessment[name].reason)
    && (catalog.review_items || []).every(item => {
      if (item.status !== 'reviewed' || !item.reviewer || !item.reason) return false;
      if (!['image', 'attachment'].includes(item.kind)) return true;
      const file = item.file && sourcePath(baseDir, item.file);
      if (!file || !item.sha256 || !fs.existsSync(file) || sha256File(file) !== item.sha256.replace(/^sha256:/, '')) return false;
      pins.set(file, { file, sha256: sha256File(file) }); return true;
    });
  const inventoryComplete = understandingComplete && catalog.complete === true && documents.length > 0 && !unlistedSources.length && documents.every(doc => !doc.issues.length)
    && rules.every(rule => rule.status === 'confirmed');
  const contract = { version: 1, scope: catalog.scope || 'unspecified', inventory_complete: inventoryComplete,
    inventory_issues: [...(catalog.complete === true && !documents.length ? ['SOURCE_INVENTORY_REQUIRED'] : []),
      ...(unlistedSources.length ? ['RULE_SOURCES_OUTSIDE_INVENTORY'] : []),
      ...(catalog.complete !== true ? ['PARTIAL_RULE_INVENTORY'] : []), ...packetIssues, ...(!understandingComplete ? ['UNDERSTANDING_REVIEW_INCOMPLETE'] : [])], rules, documents, revisions: [...pins.values()] };
  return { ...contract, revision: hashDefinition(contract) };
}

function contractIssues(contract, digests = new Map()) {
  if (!contract || contract.version !== 1 || !Array.isArray(contract.rules) || !contract.rules.length) return ['RULE_CONTRACT_REQUIRED'];
  const { revision, ...content } = contract;
  const issues = revision !== hashDefinition(content) ? ['RULE_CONTRACT_CHANGED'] : [];
  for (const ref of contract.revisions || []) {
    const file = require('./output-store').resolve(ref.file);
    if (!digests.has(file)) digests.set(file, fs.existsSync(file) ? sha256File(ref.file) : null);
    if (!digests.get(file) || digests.get(file) !== ref.sha256) issues.push(`RULE_SOURCE_CHANGED: ${ref.file}`);
  }
  return issues;
}

// Never trust matching revision labels alone: verify each case's contract body.
function invalidCaseContract(cases) {
  const digests = new Map();
  return cases.some(c => contractIssues(c.metadata.requirement_contract,digests).length);
}

module.exports = { compileRequirementContract, contractIssues: contract => contractIssues(contract), invalidCaseContract, evidence };
