'use strict';

// Source code is task evidence. Configuration and results stay in local state;
// this module never writes the business knowledge catalog or executes repo code.
const fs = require('node:fs'), path = require('node:path');
const { execFileSync } = require('node:child_process');
const { ROOT, readDocument, writeDocument, sha256File, hashDefinition } = require('./common');
const DEFAULT_CONFIG = path.join(ROOT, '.test-workbench/local/code-repositories.json');
const REVIEW_KINDS = ['navigation', 'api-chain', 'data-dependency', 'change-impact'];
const EXTENSIONS = new Set(['.vue','.ts','.tsx','.js','.jsx','.mjs','.cjs','.java','.kt','.xml','.sql','.json','.yaml','.yml','.properties','.conf','.cs','.py','.go']);
const SECRET = /password|passwd|secret|cookie|authorization|credential|passphrase|private.?key|(?:api|access).?key|connection.?string|jdbc:|\btoken\b|utoken|(?:api|access|refresh)[_-]?token/i;
const SKIP = /(?:^|\/)(?:node_modules|vendor|dist|build|target|coverage|\.git|\.idea|\.test-workbench)(?:\/|$)|(?:^|\/)\.env(?:\.|$)|(?:^|\/)(?:package-lock|yarn\.lock|pnpm-lock)|\.(?:pem|key|p12|pfx)$/i;
const slash = value => value.replaceAll('\\', '/');
const nonblank = s => typeof s === 'string' && Boolean(s.trim());
const strings = a => Array.isArray(a) && a.every(nonblank);

function localFile(file, configuration=false) {
  const resolved = require('./output-store').resolve(path.resolve(ROOT, file));
  const output=path.relative(path.join(ROOT,'output'),resolved);
  const base = path.join(ROOT, !configuration && output && !output.startsWith('..') && !path.isAbsolute(output)?'output':'.test-workbench');
  const rel = path.relative(base, resolved);
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) throw Error('CODE_LOCAL_TASK_PATH_REQUIRED');
  // Reject symlink/junction escapes, including non-existing output leaf paths.
  const physical = target => {
    let parent = target;
    while (!fs.existsSync(parent)) parent = path.dirname(parent);
    return path.resolve(fs.realpathSync(parent), path.relative(parent, target));
  };
  const actual = path.relative(physical(base), physical(resolved));
  if (actual.startsWith('..') || path.isAbsolute(actual)) throw Error('CODE_LOCAL_TASK_PATH_REQUIRED');
  return resolved;
}

function loadConfig(ref, { optional = false } = {}) {
  const file = localFile(ref || process.env.CODE_ASSIST_CONFIG || DEFAULT_CONFIG,true);
  if (!fs.existsSync(file)) {
    if (optional) return null;
    throw Error('LOCAL_CODE_CONFIG_NOT_FOUND');
  }
  const value = readDocument(file);
  if (value.version !== 1 || !Array.isArray(value.repositories) || !value.repositories.length) throw Error('LOCAL_CODE_CONFIG_INVALID');
  const ids = new Set();
  for (const r of value.repositories) {
    if (!/^[a-zA-Z0-9][a-zA-Z0-9_-]*$/.test(r.id || '') || ids.has(r.id)
      || !['frontend','backend','job','shared'].includes(r.kind) || !strings(r.systems) || !r.systems.length
      || !nonblank(r.root) || !path.isAbsolute(r.root)) throw Error('LOCAL_CODE_REPOSITORY_INVALID');
    ids.add(r.id);
    if (r.base_ref !== undefined && !nonblank(r.base_ref) || r.head_ref !== undefined && !nonblank(r.head_ref)) throw Error('LOCAL_CODE_REF_INVALID');
    if (r.deployment !== undefined && (!nonblank(r.deployment.environment) || !nonblank(r.deployment.revision))) throw Error('LOCAL_CODE_DEPLOYMENT_INVALID');
  }
  return { file, sha256: sha256File(file), value };
}

function git(root, args, encoding = 'utf8') {
  return execFileSync('git', ['--no-optional-locks', '-C', root, ...args], {
    encoding, timeout: 15000, maxBuffer: 32 * 1024 * 1024, windowsHide: true,
    stdio: ['ignore', 'pipe', 'ignore'], env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_OPTIONAL_LOCKS: '0' },
  });
}
function resolveRevision(root, ref) {
  if (!nonblank(ref) || ref.startsWith('-') || /[\r\n\0]/.test(ref)) throw Error('LOCAL_CODE_REF_INVALID');
  return git(root, ['rev-parse','--verify','--end-of-options',ref + '^{commit}']).trim();
}
function sourceFile(root, relative) {
  const file = path.resolve(root, relative), rel = path.relative(root, file);
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) throw Error('CODE_SOURCE_OUTSIDE_REPOSITORY');
  if (fs.lstatSync(file).isSymbolicLink()) throw Error('CODE_SOURCE_SYMLINK');
  const real = fs.realpathSync(file), realRel = path.relative(fs.realpathSync(root), real);
  if (realRel.startsWith('..') || path.isAbsolute(realRel)) throw Error('CODE_SOURCE_OUTSIDE_REPOSITORY');
  return real;
}
function eligible(name) { return !SKIP.test(slash(name)) && EXTENSIONS.has(path.extname(name).toLowerCase()); }
function workingRevision(root) {
  // Hash tracked changes without serializing patch contents (which may contain secrets).
  const tracked = git(root, ['diff','--no-ext-diff','--no-textconv','--binary','HEAD','--','.'], null);
  const untracked = git(root, ['ls-files','-z','--others','--exclude-standard','--','.']).split('\0').filter(Boolean).filter(eligible).sort();
  if (untracked.length > 10000) throw Error('CODE_WORKTREE_TOO_LARGE');
  return hashDefinition({ tracked: require('./common').sha256Bytes(tracked), untracked: untracked.map(name => {
    try {
      const file=sourceFile(root,name);
      if (fs.statSync(file).size>4*1024*1024) throw Error('CODE_WORKTREE_TOO_LARGE');
      return [name, sha256File(file)];
    } catch (error) { if (error.message==='CODE_WORKTREE_TOO_LARGE') throw error; return [name, 'unreadable-or-symlink']; }
  }) });
}
function repositoryIdentity(r) {
  if (!fs.existsSync(r.root) || !fs.statSync(r.root).isDirectory()) throw Error('CODE_REPOSITORY_NOT_FOUND');
  const head = resolveRevision(r.root, 'HEAD');
  return { head, branch: git(r.root, ['branch','--show-current']).trim() || null, working_revision: workingRevision(r.root) };
}
function changedFiles(root, base, head) {
  const parts = git(root, ['diff','--no-ext-diff','--name-status','--no-renames','--relative','-z',base,head,'--','.']).split('\0');
  const result = [];
  for (let i = 0; i + 1 < parts.length; i += 2) result.push({ status: parts[i], file: slash(parts[i + 1]) });
  return result;
}
function bounded(value, fallback, max) {
  if (value === undefined) return fallback;
  if (!Number.isInteger(value) || value < 1 || value > max) throw Error('CODE_QUERY_LIMIT_INVALID');
  return value;
}
function collectRepository(r, query) {
  let identity;
  try { identity = repositoryIdentity(r); }
  catch { return { id:r.id, kind:r.kind, systems:r.systems, status:'unavailable', reason:'Repository missing, unreadable, too large, or not a usable Git checkout.', evidence:[] }; }
  const limits = { max_files:bounded(query.max_files,10000,30000), max_matches:bounded(query.max_matches,200,1000), max_file_bytes:bounded(query.max_file_bytes,1024*1024,4*1024*1024),max_total_bytes:bounded(query.max_total_bytes,32*1024*1024,128*1024*1024) };
  const all = [...new Set(git(r.root, ['ls-files','-z','--cached','--others','--exclude-standard','--','.']).split('\0').filter(Boolean))].filter(eligible).sort();
  const evidence = [], skipped = [], files = all.slice(0, limits.max_files);
  let matchLimit = false, byteLimit=false, scannedBytes=0, scannedFiles=0;
  for (const name of files) {
    if (evidence.length >= limits.max_matches) { matchLimit = true; break; }
    let file, bytes;
    try {
      file = sourceFile(r.root, name);
      if (!fs.statSync(file).isFile()) continue;
      if (fs.statSync(file).size > limits.max_file_bytes) { skipped.push({file:slash(name),reason:'size-limit'}); continue; }
      if (scannedBytes+fs.statSync(file).size>limits.max_total_bytes) { byteLimit=true; break; }
      bytes = fs.readFileSync(file);
      scannedBytes+=bytes.length;scannedFiles++;
    } catch { skipped.push({file:slash(name),reason:'unreadable-or-symlink'}); continue; }
    if (bytes.includes(0)) { skipped.push({file:slash(name),reason:'binary'}); continue; }
    const lines = bytes.toString('utf8').split(/\r?\n/), sha256 = require('./common').sha256Bytes(bytes);
    for (let i = 0; i < lines.length; i++) {
      const terms = query.terms.filter(term => lines[i].toLowerCase().includes(term.toLowerCase()));
      if (!terms.length) continue;
      if (SECRET.test(lines[i])) { skipped.push({file:slash(name),line:i+1,reason:'sensitive-line'}); continue; }
      evidence.push({ id:`${r.id}:${evidence.length+1}`, repository:r.id, file:slash(name), sha256, line:i+1,
        snippet:lines[i].slice(0,500), snippet_truncated:lines[i].length>500, matched_terms:terms, status:'candidate' });
      if (evidence.length >= limits.max_matches) { matchLimit = true; break; }
    }
  }
  const base = r.base_ref ? resolveRevision(r.root, r.base_ref) : null;
  const head = r.head_ref ? resolveRevision(r.root, r.head_ref) : identity.head;
  return { id:r.id, kind:r.kind, systems:r.systems, status:'collected', ...identity,
    evidence_basis:'current-working-tree', limits, total_eligible_files:all.length, scanned_files:scannedFiles,scanned_bytes:scannedBytes,
    truncated:all.length>limits.max_files || matchLimit || byteLimit, skipped,
    comparison:base ? {base,head,changed_files:changedFiles(r.root,base,head),basis:'committed-revisions; findings use current working tree'} : null,
    deployment: { environment:r.deployment?.environment||null, declared_revision:r.deployment?.revision||null,
      checkout_matches_declared_revision:r.deployment ? resolveRevision(r.root,r.deployment.revision)===identity.head : null,
      verification:'not-verified-against-running-environment' }, evidence };
}
function collect({ workflow, query, output }) {
  const state = readDocument(localFile(workflow));
  if (!state.code_assistance?.enabled) throw Error('WORKFLOW_CODE_ASSISTANCE_NOT_ENABLED');
  const config = loadConfig(state.code_assistance.config.file);
  if (config.sha256 !== state.code_assistance.config.sha256) throw Error('LOCAL_CODE_CONFIG_CHANGED_START_NEW_WORKFLOW');
  if (!state.artifacts?.evidence || !state.artifacts?.knowledge) throw Error('CODE_REQUIREMENT_AND_KNOWLEDGE_REQUIRED');
  state.artifacts = require('./common').artifactReferences(state.artifacts);
  const knowledge = readDocument(state.artifacts.knowledge.file);
  if (sha256File(state.artifacts.evidence.file)!==state.artifacts.evidence.sha256 || sha256File(state.artifacts.knowledge.file)!==state.artifacts.knowledge.sha256) throw Error('CODE_UPSTREAM_CHANGED');
  if (!strings(query.systems) || !query.systems.length || !strings(query.terms) || !query.terms.length
    || query.terms.length>40 || query.terms.some(x=>x.length>200) || query.systems.some(s=>!knowledge.scope.systems.includes(s))
    || knowledge.scope.systems.some(s=>!query.systems.includes(s))) throw Error('CODE_QUERY_SCOPE_AND_TERMS_REQUIRED');
  for (const s of query.systems) if (!config.value.repositories.some(r=>r.systems.includes(s))) throw Error('CODE_SYSTEM_NOT_CONFIGURED');
  const selected = config.value.repositories.filter(r=>r.systems.some(s=>query.systems.includes(s)));
  output = localFile(output);
  if (fs.existsSync(output)) throw Error('CODE_EVIDENCE_OUTPUT_EXISTS');
  const result = { operation:'local_code_assistance', version:1, content_kind:'code-evidence', collected_at:new Date().toISOString(),
    source_evidence:state.artifacts.evidence, source_knowledge:{file:state.artifacts.knowledge.file,sha256:state.artifacts.knowledge.sha256},
    config:{file:config.file,sha256:config.sha256}, query,
    repositories:selected.map(r=>collectRepository(r,query)), review:null,
    limitations:['Literal matches are candidate locations, not confirmed call chains or business rules.',
      'Source is read-only; repository scripts, builds and network operations are not executed.',
      'Checkout and declared deployment revisions do not prove the running environment revision.',
      'Limits and skipped files require review. Code evidence does not replace requirement oracles, DOM observations or media verification.'] };
  writeDocument(output,result); return result;
}

function validateReport(report, { checkCurrent = true } = {}) {
  if (report.operation!=='local_code_assistance' || report.content_kind!=='code-evidence' || report.version!==1
    || !report.repositories?.length || !report.config?.file) throw Error('LOCAL_CODE_EVIDENCE_REQUIRED');
  const config=loadConfig(report.config.file);
  if (config.sha256!==report.config.sha256) throw Error('LOCAL_CODE_CONFIG_CHANGED');
  const selected=config.value.repositories.filter(r=>r.systems.some(s=>report.query?.systems?.includes(s)));
  if (selected.length!==report.repositories.length || new Set(report.repositories.map(r=>r.id)).size!==selected.length
    || selected.some(r=>!report.repositories.some(row=>row.id===r.id))) throw Error('CODE_REPOSITORY_INVENTORY_CHANGED');
  const ids=new Set();
  for (const row of report.repositories) {
    const sources=new Map();
    const r=selected.find(r=>r.id===row.id);
    if (!['collected','unavailable'].includes(row.status)) throw Error('CODE_REPOSITORY_STATUS_REQUIRED');
    if (row.status==='unavailable' && checkCurrent) {
      let available=false;try{repositoryIdentity(r);available=true;}catch{}
      if(available)throw Error('LOCAL_CODE_AVAILABILITY_CHANGED');
    }
    if (row.status==='collected' && checkCurrent) {
      const current=repositoryIdentity(r);
      if (current.head!==row.head || current.working_revision!==row.working_revision) throw Error('LOCAL_CODE_CHECKOUT_CHANGED');
    }
    for (const e of row.evidence||[]) {
      if (e.repository!==r.id || !e.id || ids.has(e.id) || !Number.isInteger(e.line) || e.line<1 || !e.sha256) throw Error('CODE_EVIDENCE_REFERENCE_INVALID');
      ids.add(e.id);
      if (checkCurrent) {
        const file=sourceFile(r.root,e.file);
        if (!sources.has(file)) {
          const bytes=fs.readFileSync(file);
          sources.set(file,{sha256:require('./common').sha256Bytes(bytes),lines:bytes.toString().split(/\r?\n/)});
        }
        const source=sources.get(file);
        if (source.sha256!==e.sha256) throw Error('LOCAL_CODE_FILE_CHANGED');
        const line=source.lines[e.line-1];
        if (line===undefined || SECRET.test(line) || e.snippet!==line.slice(0,500)) throw Error('CODE_EVIDENCE_SNIPPET_CHANGED');
      }
    }
  }
  const review=report.review;
  if (!review?.reviewer || !nonblank(review.reason) || !Array.isArray(review.repository_reviews) || !Array.isArray(review.findings)
    || !Array.isArray(review.limitations)) throw Error('LOCAL_CODE_REVIEW_REQUIRED');
  if (review.repository_reviews.length!==selected.length || new Set(review.repository_reviews.map(r=>r.id)).size!==selected.length) throw Error('CODE_REPOSITORY_REVIEW_REQUIRED');
  for (const r of review.repository_reviews) {
    const row=report.repositories.find(x=>x.id===r.id);
    if (!row || !['reviewed','unavailable','not-applicable'].includes(r.decision) || !nonblank(r.reason)
      || row.status==='unavailable' && r.decision!=='unavailable') throw Error('CODE_REPOSITORY_REVIEW_REQUIRED');
  }
  if (review.findings.length!==REVIEW_KINDS.length || new Set(review.findings.map(f=>f.kind)).size!==REVIEW_KINDS.length) throw Error('CODE_ANALYSIS_DIMENSIONS_REQUIRED');
  for (const f of review.findings) {
    if (!REVIEW_KINDS.includes(f.kind) || !['reviewed','not-applicable','unresolved'].includes(f.status) || !nonblank(f.reason)
      || !Array.isArray(f.evidence_ids) || f.evidence_ids.some(id=>!ids.has(id)) || f.status==='reviewed' && !f.evidence_ids.length
      || !strings(f.affected_rule_ids) || !strings(f.proposed_scenarios)) throw Error('CODE_ANALYSIS_EVIDENCE_REQUIRED');
  }
  return report;
}
function status(ref) {
  const c=loadConfig(ref,{optional:true});
  return c ? {status:'configured',config:{file:c.file,sha256:c.sha256},repositories:c.value.repositories.map(r=>({id:r.id,kind:r.kind,systems:r.systems,available:fs.existsSync(r.root)}))}
    : {status:'not-configured',config_file:DEFAULT_CONFIG};
}
module.exports={DEFAULT_CONFIG,REVIEW_KINDS,loadConfig,status,collect,validateReport,localFile,repositoryIdentity};
