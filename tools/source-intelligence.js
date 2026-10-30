'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { ROOT, ensureDir, writeDocument, sha256File } = require('./common');

const { loadSystemCatalog } = require('./project-config');

const SKIP_DIRS = new Set(['node_modules', '.git', 'target', 'dist', 'build', 'coverage', '.idea', '.vscode', '.cache']);
const TEXT_EXTENSIONS = new Set(['.java', '.xml', '.ts', '.tsx', '.js', '.jsx', '.vue', '.html', '.yml', '.yaml', '.sql', '.md', '.json', '.properties']);
const MAX_EVIDENCE_PER_KIND = 400;
const SECRET_RE = /(password|passwd|token|secret|cookie|authorization|private.?key|access.?key|jdbc|datasource|connection.?string)/i;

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

function walk(dir) {
  if (!fs.existsSync(dir)) return [];
  const output = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory() && SKIP_DIRS.has(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) output.push(...walk(full));
    else output.push(full);
  }
  return output;
}

function safeSnippet(line) {
  const value = String(line).replace(/\s+/g, ' ').trim();
  if (!value || SECRET_RE.test(value)) return '[REDACTED_OR_EMPTY]';
  return value.length > 260 ? `${value.slice(0, 257)}...` : value;
}

function evidence(project, file, line, text, extra = {}) {
  return {
    project: project.id,
    file: path.relative(project.root, file).replaceAll(path.sep, '/'),
    line,
    snippet: safeSnippet(text),
    ...extra,
  };
}

function addLimited(target, key, value) {
  if (!target[key]) target[key] = [];
  if (target[key].length < MAX_EVIDENCE_PER_KIND && value.snippet !== '[REDACTED_OR_EMPTY]') target[key].push(value);
}

function gitRevision(dir) {
  try { return execFileSync('git', ['-C', dir, 'rev-parse', 'HEAD'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); } catch { return null; }
}

function lineRecords(text) {
  return text.split(/\r?\n/).map((line, index) => ({ line, lineNumber: index + 1 }));
}

function extractFrontend(project, file, text, result) {
  const lines = lineRecords(text);
  for (const { line, lineNumber } of lines) {
    const routeMatches = [
      line.match(/(?:path|route|url)\s*:\s*['"`]([^'"`]+)['"`]/i),
      line.match(/router\.(?:push|replace|addRoute)\s*\(\s*['"`]([^'"`]+)['"`]/i),
    ].filter(Boolean);
    for (const match of routeMatches) addLimited(result, 'routes', evidence(project, file, lineNumber, line, { value: match[1] }));
    const apiMatches = line.match(/(?:axios|request|fetch|http)\s*\.?\s*(?:get|post|put|delete|patch)?\s*\(?\s*['"`]([^'"`]*\/[^'"`]*)['"`]/i);
    if (apiMatches) addLimited(result, 'api_calls', evidence(project, file, lineNumber, line, { value: apiMatches[1] }));
    const component = line.match(/(?:import\s+[^;]+from\s+|component\s*:\s*|components\s*:\s*).*?([A-Za-z][A-Za-z0-9_-]+\.vue)/i);
    if (component) addLimited(result, 'components', evidence(project, file, lineNumber, line, { value: component[1] }));
    const selector = line.match(/(?:data-testid|aria-label|placeholder|label|prop)\s*[:=]\s*['"`]([^'"`]{2,120})['"`]/i);
    if (selector) addLimited(result, 'ui_contracts', evidence(project, file, lineNumber, line, { value: selector[1] }));
    const permission = line.match(/(?:permission|权限|role|角色|authority|authorize|can[A-Z]|has[A-Z])[^\n]{0,160}/i);
    if (permission) addLimited(result, 'permissions', evidence(project, file, lineNumber, line));
    for (const term of project.businessTerms || []) if (line.toLowerCase().includes(term.toLowerCase())) {
      addLimited(result, 'business_terms', evidence(project, file, lineNumber, line, { term }));
    }
  }
  if (path.extname(file).toLowerCase() === '.vue') {
    const headings = [...text.matchAll(/<(?:h[1-6]|el-(?:table-column|button)|button)[^>]*(?:label|prop|title)?\s*=\s*["']([^"']+)["'][^>]*>/gi)];
    for (const match of headings) addLimited(result, 'ui_labels', evidence(project, file, text.slice(0, match.index).split(/\r?\n/).length, match[0], { value: match[1] }));
  }
}

function extractJava(project, file, text, result) {
  const lines = lineRecords(text);
  let pendingMapping = null;
  for (const { line, lineNumber } of lines) {
    const mapping = line.match(/@(RequestMapping|GetMapping|PostMapping|PutMapping|DeleteMapping|PatchMapping)\s*(?:\([^)]*?(?:value\s*=\s*)?(["'][^"']+["'])[^)]*\))?/);
    if (mapping) {
      pendingMapping = { annotation: mapping[1], value: mapping[2] ? mapping[2].slice(1, -1) : '' };
      addLimited(result, 'controller_mappings', evidence(project, file, lineNumber, line, pendingMapping));
    }
    const controller = line.match(/@(RestController|Controller|Service|Mapper|Component|Scheduled)\b/);
    if (controller) addLimited(result, 'java_stereotypes', evidence(project, file, lineNumber, line, { value: controller[1] }));
    const method = line.match(/(?:public|protected|private)\s+(?:static\s+)?[\w<>?,\[\] ]+\s+(\w+)\s*\([^;{]*\)\s*(?:throws[^\{]+)?\{/);
    if (method && pendingMapping) {
      addLimited(result, 'api_endpoints', evidence(project, file, lineNumber, line, { method: method[1], ...pendingMapping }));
      pendingMapping = null;
    }
    const table = line.match(/(?:from|join|update|insert\s+into|delete\s+from)\s+([`\w.$-]+)/i);
    if (table) addLimited(result, 'table_references', evidence(project, file, lineNumber, line, { table: table[1] }));
    const permission = line.match(/(?:permission|权限|role|角色|authority|authorize|security|preAuthorize|RequiresPermissions)[^\n]{0,180}/i);
    if (permission) addLimited(result, 'permissions', evidence(project, file, lineNumber, line));
    for (const term of project.businessTerms || []) if (line.toLowerCase().includes(term.toLowerCase())) {
      addLimited(result, 'business_terms', evidence(project, file, lineNumber, line, { term }));
    }
  }
  if (file.toLowerCase().endsWith('.xml')) {
    for (const match of text.matchAll(/<(select|insert|update|delete)\b[^>]*\bid\s*=\s*["']([^"']+)["'][^>]*>/gi)) {
      const line = text.slice(0, match.index).split(/\r?\n/).length;
      addLimited(result, 'sql_statements', evidence(project, file, line, match[0], { statement_type: match[1].toLowerCase(), id: match[2] }));
    }
    for (const match of text.matchAll(/(?:from|join|update|insert\s+into|delete\s+from)\s+[`\w.$-]+/gi)) {
      const line = text.slice(0, match.index).split(/\r?\n/).length;
      addLimited(result, 'table_references', evidence(project, file, line, match[0]));
    }
  }
}

function projectSummary(project) {
  const files = walk(project.root);
  const byExtension = {};
  const assets = { routes: [], api_calls: [], api_endpoints: [], controller_mappings: [], sql_statements: [], table_references: [], permissions: [], business_terms: [], components: [], ui_contracts: [], ui_labels: [], java_stereotypes: [] };
  let totalBytes = 0;
  for (const file of files) {
    const ext = path.extname(file).toLowerCase() || '[no-extension]';
    byExtension[ext] = (byExtension[ext] || 0) + 1;
    try { totalBytes += fs.statSync(file).size; } catch {}
    if (!TEXT_EXTENSIONS.has(ext)) continue;
    let text;
    try { text = fs.readFileSync(file, 'utf8'); } catch { continue; }
    if (project.kind === 'frontend') extractFrontend(project, file, text, assets);
    else extractJava(project, file, text, assets);
  }
  return {
    id: project.id,
    kind: project.kind,
    source_path: project.root,
    git_revision: gitRevision(project.root),
    file_count: files.length,
    total_bytes: totalBytes,
    files_by_extension: byExtension,
    assets,
  };
}

function scan(options = {}) {
  const intelligence = options.projects ? {} : loadSystemCatalog(options.projectConfig).intelligence || {};
  const scanConfig = intelligence.source_scan || {};
  const root = options.sourceRoot || process.env.HARNESS_SOURCE_ROOT || process.env.MARKET_SOURCE_ROOT || intelligence.source_root;
  if (!root) throw Error('SOURCE_ROOT_REQUIRED');
  const sourceRoot = path.resolve(root), definitions = options.projects || scanConfig.projects;
  if (!Array.isArray(definitions) || !definitions.length) throw Error('SOURCE_PROJECTS_REQUIRED');
  const businessTerms = options.businessTerms || scanConfig.business_terms || [];
  if (!Array.isArray(businessTerms) || businessTerms.some(t => typeof t !== 'string' || !t.trim())) throw Error('SOURCE_TERMS_INVALID');
  const projects = definitions.map((item) => ({ ...item, businessTerms, root: path.resolve(sourceRoot, item.path) }));
  const result = {
    schema_version: 1,
    generated_at: new Date().toISOString(),
    source_root: sourceRoot,
    method: 'deterministic-source-scan-with-evidence',
    privacy: { secrets_redacted: true, business_rows_not_captured: true, max_evidence_per_kind: MAX_EVIDENCE_PER_KIND },
    projects: projects.filter((item) => fs.existsSync(item.root)).map(projectSummary),
    missing_projects: projects.filter((item) => !fs.existsSync(item.root)).map((item) => ({ id: item.id, path: item.root })),
  };
  if (options.output) writeDocument(path.resolve(options.output), result);
  return result;
}

function main() {
  const cli = parseArgs(process.argv.slice(2));
  if (cli._[0] !== 'scan') {
    console.error('Usage: node tools/source-intelligence.js scan --project-config <catalog> --source-root <dir> --output <yaml>');
    process.exitCode = 1;
    return;
  }
  const result = scan({ projectConfig: cli['project-config'], sourceRoot: cli['source-root'], output: cli.output });
  console.log(JSON.stringify({
    source_root: result.source_root,
    projects: result.projects.map((item) => ({ id: item.id, kind: item.kind, files: item.file_count, routes: item.assets.routes.length, api_calls: item.assets.api_calls.length, api_endpoints: item.assets.api_endpoints.length, sql_statements: item.assets.sql_statements.length })),
    missing_projects: result.missing_projects,
    output: cli.output ? path.resolve(cli.output) : null,
  }, null, 2));
}

if (require.main === module) main();
module.exports = { scan, walk, safeSnippet };
Object.defineProperty(module.exports, 'DEFAULT_PROJECTS', { enumerable: true, get: () => loadSystemCatalog().intelligence?.source_scan?.projects || [] });
