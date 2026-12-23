'use strict';

// Persistent business knowledge built from a one-time source scan, runtime browser
// evidence, and the project catalog. Requirement runs load this artifact instead
// of scanning the source tree again. Use `refresh` explicitly when code changes.
const fs = require('node:fs');
const path = require('node:path');
const { ROOT, readDocument, writeDocument, sha256File, hashDefinition } = require('./common');
const { scan } = require('./source-intelligence');
const { loadProjectCatalog } = require('./project-assets');

function parseArgs(argv) {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (!token.startsWith('--')) { out._.push(token); continue; }
    const key = token.slice(2);
    const next = argv[i + 1];
    if (next && !next.startsWith('--')) { out[key] = next; i += 1; } else out[key] = true;
  }
  return out;
}

function resolveRef(ref, fallback) {
  const value = ref || fallback;
  if (!value) return null;
  return path.isAbsolute(value) ? value : path.resolve(ROOT, value);
}

function readRequired(file, label) {
  if (!file || !fs.existsSync(file)) throw new Error(`${label}_NOT_FOUND: ${file || '[missing]'}`);
  return readDocument(file);
}

function unique(values, key = (value) => JSON.stringify(value)) {
  const seen = new Set();
  return values.filter((value) => {
    const id = key(value);
    if (seen.has(id)) return false;
    seen.add(id);
    return true;
  });
}

function evidenceRef(file, source, extra = {}) {
  return {
    source,
    file,
    revision: fs.existsSync(file) ? `sha256:${sha256File(file)}` : null,
    ...extra,
  };
}

function sourceCounts(source) {
  return (source.projects || []).map((project) => ({
    id: project.id,
    kind: project.kind,
    source_path: project.source_path,
    git_revision: project.git_revision,
    file_count: project.file_count,
    assets: Object.fromEntries(Object.entries(project.assets || {}).map(([name, values]) => [name, Array.isArray(values) ? values.length : 0])),
  }));
}

function flattenSourceAssets(source) {
  const all = [];
  for (const project of source.projects || []) {
    for (const [kind, values] of Object.entries(project.assets || {})) {
      if (!Array.isArray(values)) continue;
      for (const value of values) all.push({ ...value, project: value.project || project.id, asset_kind: kind });
    }
  }
  return all;
}

function deriveFacts({ catalog, source, browser }) {
  const sourceAssets = flattenSourceAssets(source);
  const sourceFrontend = source.projects?.find((project) => project.kind === 'frontend');
  const browserPage = browser && {
    system: browser.system || null,
    title: browser.title || null,
    url: browser.url || null,
    route: browser.route || null,
    menus: browser.menus || [],
    controls: browser.controls || [],
    tables: browser.tables || [],
    navigation: browser.navigation || {},
  };
  const pages = Object.entries(catalog.pages || {}).map(([id, page]) => ({ id, ...page }));
  if (browserPage?.route && !pages.some((page) => page.route === browserPage.route)) {
    pages.push({
      id: 'browser-observed-current-page',
      system: browserPage.system,
      route: browserPage.route,
      title: browserPage.title,
      source: 'browser-evidence',
    });
  }
  const apiCandidates = sourceAssets.filter((item) => ['api_calls', 'api_endpoints', 'controller_mappings'].includes(item.asset_kind));
  const databaseCandidates = sourceAssets.filter((item) => ['table_references', 'sql_statements'].includes(item.asset_kind));
  const uiCandidates = sourceAssets.filter((item) => ['routes', 'components', 'ui_contracts', 'ui_labels'].includes(item.asset_kind));
  const terms = unique(sourceAssets.filter((item) => item.asset_kind === 'business_terms').map((item) => ({ term: item.term, project: item.project, file: item.file, line: item.line, snippet: item.snippet })), (item) => `${item.term}|${item.project}|${item.file}|${item.line}`);
  return {
    systems: Object.entries(catalog.systems || {}).map(([id, value]) => ({ id, label: value.label, runtime: catalog.runtime?.[id] || null })),
    navigation: catalog.navigation || {},
    pages,
    browser_observations: browserPage ? [browserPage] : [],
    ui_candidates: uiCandidates,
    api_candidates: apiCandidates,
    database_candidates: databaseCandidates,
    business_terms: terms,
    source_projects: sourceCounts(source),
    permissions_candidates: sourceAssets.filter((item) => item.asset_kind === 'permissions'),
    java_stereotypes: sourceAssets.filter((item) => item.asset_kind === 'java_stereotypes'),
    explicit_oracles: catalog.oracles || [],
    frontend_projects: sourceFrontend ? [sourceFrontend.id] : [],
  };
}

function buildBusinessKnowledge(options = {}) {
  const catalogFile = resolveRef(options.catalog, path.join('projects', 'market-system', 'system-catalog.yaml'));
  const catalog = loadProjectCatalog(catalogFile);
  const sourceFile = resolveRef(options.sourceCatalog, catalog.intelligence?.source_catalog);
  const browserFile = resolveRef(options.browserEvidence, catalog.intelligence?.browser_evidence);
  const source = readRequired(sourceFile, 'SOURCE_CATALOG');
  const browser = browserFile && fs.existsSync(browserFile) ? readRequired(browserFile, 'BROWSER_EVIDENCE') : null;
  const facts = deriveFacts({ catalog, source, browser });
  const knowledge = {
    schema_version: 1,
    knowledge_id: catalog.project_id || 'project',
    generated_at: new Date().toISOString(),
    status: 'ready-for-requirement-enrichment',
    method: {
      strategy: 'hybrid-persistent-business-knowledge',
      deterministic_scan: 'structure and candidate evidence',
      deep_code_reader: 'evidence-chain and module-understanding method, not a runtime dependency',
      browser: 'runtime truth and dynamic-page evidence',
      source_scan_on_requirement_run: false,
    },
    provenance: {
      catalog: evidenceRef(catalogFile, 'system-catalog'),
      source_catalog: evidenceRef(sourceFile, 'deterministic-source-scan', { generated_at: source.generated_at, source_root: source.source_root, method: source.method }),
      browser_evidence: browserFile && fs.existsSync(browserFile) ? evidenceRef(browserFile, 'browser-observation', { captured_at: browser.captured_at, url: browser.url, route: browser.route }) : null,
    },
    policy: {
      source_is_candidate_evidence: true,
      browser_fact_overrides_missing_static_route: true,
      explicit_oracle_required_before_execution: true,
      database_default: 'read-only; test database writes require explicit test-only policy',
      secrets_and_business_rows_persisted: false,
    },
    facts,
    gaps: {
      requires_requirement_oracle: true,
      unresolved: [
        'business acceptance criteria are supplied per requirement',
        'role/account permissions require environment assets',
        'test data generation requires verified test database access',
      ],
    },
    knowledge_hash: null,
  };
  knowledge.knowledge_hash = hashDefinition({ ...knowledge, knowledge_hash: null });
  if (options.output) writeDocument(path.resolve(options.output), knowledge);
  return knowledge;
}

function refreshBusinessKnowledge(options = {}) {
  const catalogFile = resolveRef(options.catalog, path.join('projects', 'market-system', 'system-catalog.yaml'));
  const catalog = loadProjectCatalog(catalogFile);
  const sourceFile = resolveRef(options.sourceCatalog, catalog.intelligence?.source_catalog);
  const sourceRoot = options.sourceRoot || catalog.intelligence?.source_root;
  if (!sourceFile || !sourceRoot) throw new Error('SOURCE_REFRESH_REQUIRES_SOURCE_ROOT_AND_OUTPUT');
  scan({ sourceRoot, output: sourceFile });
  return buildBusinessKnowledge(options);
}

function currentProvenanceState(knowledge) {
  const checks = [];
  for (const [key, label] of [['source_catalog', 'source_catalog'], ['browser_evidence', 'browser_evidence']]) {
    const recorded = knowledge.provenance?.[key];
    if (!recorded?.file || !fs.existsSync(recorded.file)) {
      checks.push({ asset: label, status: 'missing', file: recorded?.file || null });
      continue;
    }
    const current = `sha256:${sha256File(recorded.file)}`;
    checks.push({ asset: label, status: current === recorded.revision ? 'current' : 'changed', file: recorded.file, recorded_revision: recorded.revision, current_revision: current });
  }
  return checks;
}

function loadBusinessKnowledge(ref = path.join('projects', 'market-system', 'snapshots', 'business-knowledge.yaml')) {
  const file = resolveRef(ref);
  const knowledge = readRequired(file, 'BUSINESS_KNOWLEDGE');
  if (knowledge.schema_version !== 1 || !knowledge.knowledge_hash) throw new Error(`INVALID_BUSINESS_KNOWLEDGE: ${file}`);
  const expectedHash = hashDefinition({ ...knowledge, knowledge_hash: null });
  if (expectedHash !== knowledge.knowledge_hash) throw new Error(`CORRUPT_BUSINESS_KNOWLEDGE: ${file}`);
  const provenance = currentProvenanceState(knowledge);
  return { ...knowledge, __file: file, __provenance: provenance, __stale: provenance.some((item) => item.status === 'changed' || item.status === 'missing') };
}

function statusBusinessKnowledge(ref = path.join('projects', 'market-system', 'snapshots', 'business-knowledge.yaml')) {
  const file = resolveRef(ref);
  if (!fs.existsSync(file)) return { status: 'missing', file };
  const knowledge = loadBusinessKnowledge(file);
  return {
    status: knowledge.__stale ? 'stale-snapshot-use-refresh-to-update' : knowledge.status,
    file,
    generated_at: knowledge.generated_at,
    knowledge_hash: knowledge.knowledge_hash,
    provenance: knowledge.__provenance,
    source_scan_on_requirement_run: knowledge.method?.source_scan_on_requirement_run === true,
    pages: knowledge.facts?.pages?.length || 0,
    api_candidates: knowledge.facts?.api_candidates?.length || 0,
    database_candidates: knowledge.facts?.database_candidates?.length || 0,
    browser_observations: knowledge.facts?.browser_observations?.length || 0,
  };
}

function main() {
  const cli = parseArgs(process.argv.slice(2));
  const command = cli._[0];
  const output = cli.output || path.join('projects', 'market-system', 'snapshots', 'business-knowledge.yaml');
  try {
    let result;
    if (command === 'build') result = buildBusinessKnowledge({ catalog: cli.catalog, sourceCatalog: cli['source-catalog'], browserEvidence: cli['browser-evidence'], output });
    else if (command === 'refresh') result = refreshBusinessKnowledge({ catalog: cli.catalog, sourceCatalog: cli['source-catalog'], browserEvidence: cli['browser-evidence'], sourceRoot: cli['source-root'], output });
    else if (command === 'status') result = statusBusinessKnowledge(cli.file || output);
    else if (command === 'index' || command === 'validate') {
      const {index,overview,validate}=require('./knowledge');
      const db=index({root:ROOT,force:command==='validate' || Boolean(cli.force)});
      result=command==='validate' ? validate(ROOT,db) : {version:db.version,entries:db.rows.length,changed:db.changed,removed:db.removed,overview:overview(db)};
    } else if (command === 'search' || command === 'context') {
      const {context,forWorkflow}=require('./knowledge/context');
      if (cli.workflow) {
        const workflow=readRequired(resolveRef(cli.workflow),'WORKFLOW');
        result=forWorkflow(workflow,cli.stage || 'analysis',{root:ROOT,limit:cli.limit,query:cli.query,type:cli.type});
      } else if (cli.context) {
        const input=readRequired(resolveRef(cli.context),'CONTEXT');
        const business_context=input.business_context?require('./knowledge/scenarios').resolve(input):input;
        result=context({...cli,root:ROOT,business_context,stage:cli.stage || (command==='context'?'analysis':undefined)});
      } else {
        if (!cli.query && !cli.module && !cli.feature && !cli.media && !cli.line && !cli['business-line']) throw Error('Provide --query, --workflow or scope filters');
        result=context({...cli,root:ROOT,stage:cli.stage || (command==='context'?'analysis':undefined)});
      }
    }
    else {
      console.error('Usage: npm run knowledge -- index|validate|search --query <text>|context --workflow <file> [--stage <stage>] | build|refresh|status [--catalog <file>] [--source-catalog <file>] [--browser-evidence <file>] [--source-root <dir>] [--output <file>]');
      process.exitCode = 1;
      return;
    }
    console.log(JSON.stringify(result && result.facts ? { output: path.resolve(output), knowledge_hash: result.knowledge_hash, pages: result.facts.pages.length, api_candidates: result.facts.api_candidates.length, database_candidates: result.facts.database_candidates.length } : result, null, 2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}

if (require.main === module) main();
module.exports = { buildBusinessKnowledge, refreshBusinessKnowledge, loadBusinessKnowledge, statusBusinessKnowledge, deriveFacts };
