'use strict';
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');
const { parseEnv } = require('node:util');
const { methods, checkAssets } = require('./template/distribution/knowledge-assets.cjs');
const root = path.resolve(__dirname, '../..');
const checkOnly = process.argv.includes('--check-only');
const out = path.join(root, '.artifacts', 'releases', `agent-auto-test-${Date.now()}`);
const files = new Map();
const read = name => files.get(name).toString('utf8').replace(/^\uFEFF/, '');
function write(name, body) {
  files.set(name, body);
}
function copy(name, source = name) {
  const file = path.join(root, source);
  if (!fs.lstatSync(file).isFile() || fs.realpathSync(file) !== file) throw Error('NON_REGULAR_RELEASE_INPUT:' + source);
  write(name, fs.readFileSync(file));
}
// Ignore state even if it has been created under a source subtree. Do not follow junctions.
function tree(dir, allowed) {
  const source = path.join(root, dir);
  if (fs.lstatSync(source).isSymbolicLink()) throw Error('RELEASE_LINK:' + dir);
  for (const item of fs.readdirSync(source, { withFileTypes: true })) {
    const name = dir + '/' + item.name;
    if (item.name.startsWith('.') || /^(?:node_modules|__pycache__|venv|tests?|fixtures?|output|reports?|evidence|coverage|artifacts|logs?|snapshots?|runs?|audit|backups?|secrets?|local|tmp)$/i.test(item.name)) continue;
    if (item.isSymbolicLink()) throw Error('RELEASE_LINK:' + name);
    if (item.isDirectory()) tree(name, allowed);
    else if (item.isFile() && allowed.test(name)) copy(name);
  }
}
// Runtime sources, not arbitrary JSON, browser profiles, test recordings or dev scripts.
for (const dir of ['tools','core']) tree(dir, /^(?!.*\.(?:test|spec|local)\.)(?:tools|core)\/(?:[\w-]+\/)*[\w-]+\.(?:js|cjs|py)$/);
for (const name of ['manifest.json','popup.html','README.md']) copy('tools/browser-extensions/login-state-recorder/' + name);
for (const name of ['package.json','package-lock.json','requirements.txt','ops-tools/catalog.json','ops-tools/README.md']) copy(name);
tree('ops-tools', /^ops-tools\/market_(?:admin|job)\/\w+\.py$/);
for (const name of ['.env.example','AGENTS.md','README.md','DEEPSEEK-QUICKSTART.md','harness.cmd','setup.cmd','test-workbench.yaml',
  'projects/example/system-catalog.yaml','environments/local-demo.json','docs/business-knowledge/README.md',
  ...['doctor','knowledge-assets','demo','requirements-smoke','understanding-smoke','agent-workflow-smoke','page-data-smoke','dws-fixture'].map(n => `distribution/${n}.cjs`)
]) copy(name, 'scripts/distribution/template/' + name);
for (const file of methods) copy(file);
copy('distribution/navigation-smoke.test.cjs', 'test/navigation-guard.test.js');
for (const skill of ['requirement-document','agent-workflow','acceptance-workflow','test-data','test-case-design','test-case-binding','test-execution-preflight','test-run-diagnosis','test-experience-loop']) copy(`skills/${skill}/SKILL.md`);
for (const dir of ['test-data','business-knowledge/control','business-knowledge/methods','business-knowledge/shared']) tree('docs/' + dir, /\.md$/);
const status = 'docs/business-knowledge/control/bytedance/source-status.json';
copy(status);
const metadata = JSON.parse(read(status));
delete metadata.source_root;
write(status, JSON.stringify(metadata, null, 2) + '\n');
for (const name of ['data-cli','data-assertions','agent-data','redis-cli','redis-business','data-fixtures','fixture-crash-recovery',
  'dingtalk-cli','current-report','output-layout','acceptance-workflow','tool-execution','workflow-completion','page-binding-separation',
  'execution-performance','review-reuse','capability-index','tt-control',
  'context-preflight','code-assisted-testing','drama-confirmed-rules','business-like-test-data','check-planning','execution-agents','model-grading']) copy(`docs/runtime/${name}.md`);
copy('docs/runtime/database-inventory.md');
for (const name of ['requirement-understanding','scenario-matrix','generation-review','framework/system-routing','agent-workflow',
  'experience-workflow','structured-test-design','business-test-design','business-coverage','business-knowledge/batch-creation-testing',
  'page-data-reliability','navigation-reliability']) copy(`docs/${name}.md`);
for (const name of ['system-catalog.example.yaml','test-design-profile.json','business-like-fixtures.example.json','code-repositories.example.json','code-query.example.json']) copy('docs/examples/' + name);

const pkg = JSON.parse(read('package.json'));
const lock = JSON.parse(read('package-lock.json'));
for (const [name, range] of Object.entries(pkg.dependencies)) {
  if (lock.packages[''].dependencies[name] !== range || !lock.packages['node_modules/' + name]?.version) throw Error('UNLOCKED_DEPENDENCY:' + name);
}
for (const [name, entry] of Object.entries(lock.packages)) {
  if (name && (!entry.integrity || !/^https:\/\/registry\.npmjs\.org\/[\w@./-]+$/.test(entry.resolved))) throw Error('NON_PORTABLE_DEPENDENCY:' + name);
}
// Do not inherit lifecycle hooks or commands that refer to source-only files or run evidence.
pkg.scripts = Object.fromEntries(Object.entries(pkg.scripts).filter(([key, value]) =>
  !/^(?:pre|post|install|prepare|publish|test|package:|ask:)/.test(key) && /^node tools\/[\w-]+\.js$/.test(value)));
Object.assign(pkg.scripts, {
  doctor: 'node distribution/doctor.cjs', demo: 'node distribution/demo.cjs', 'demo:dry-run': 'node distribution/demo.cjs --dry-run',
  'requirements:smoke': 'node distribution/requirements-smoke.cjs', 'requirements:rules-smoke': 'node distribution/understanding-smoke.cjs',
  'agent:smoke': 'node distribution/agent-workflow-smoke.cjs', 'agent:failure-smoke': 'node distribution/agent-workflow-smoke.cjs --failure',
  'reliability:smoke': 'node distribution/page-data-smoke.cjs','agent:navigation-smoke': 'node --test distribution/navigation-smoke.test.cjs'
});
for (const key of ['agent','data','tool','knowledge','experience','requirements','execute','fixtures','market:session']) if (!pkg.scripts[key]) throw Error('SCRIPT_REQUIRED:' + key);
for (const [key, command] of Object.entries(pkg.scripts)) if (!files.has(command.replace('node --test ', 'node ').split(' ')[1])) throw Error('MISSING_SCRIPT:' + key);
write('package.json', JSON.stringify(pkg, null, 2) + '\n');
const env = parseEnv(read('.env.example'));
for (const key of ['TEST_DB_HOST','TEST_DB_NAME','TEST_DB_USER','TEST_DB_PASSWORD','TEST_DATABASE_URL','REDIS_SERVERS','REDIS_PASS','DATA_MYSQL_WRITE_TARGET','DATA_MYSQL_WRITE_TABLES','DATA_MYSQL_UNIQUE_INDEXES','DATA_REDIS_WRITE_PREFIXES']) {
  if (env[key] !== '') throw Error('EMPTY_EXAMPLE_REQUIRED:' + key);
}
for (const key of ['DATA_MYSQL_WRITE','DATA_REDIS_WRITE']) if (env[key] !== 'false') throw Error('WRITE_ENABLED_IN_TEMPLATE:' + key);
for (const [key,value] of Object.entries(env)) {
  if (value && !/^(?:DATA_ENVIRONMENT|DATA_(?:MYSQL_WRITE|REDIS_WRITE)|REDIS_TLS|TEST_DB_PORT|DATA_(?:MYSQL_|REDIS_)?(?:TOTAL_TIMEOUT_MS|TIMEOUT_MS|MAX_ROWS|MAX_AFFECTED|MAX_OPS|MAX_ITEMS))$/.test(key)) throw Error('NONEMPTY_CREDENTIAL_TEMPLATE:' + key);
}
// Only rewrite the distributed copy. Links to source-only tests and private knowledge are not executable dependencies.
for (const name of files.keys()) {
  if (!/\.md$|^tools\/tapd-acceptance\.py$/.test(name)) continue;
  const original = read(name);
  const portable = original.replace(/\[([^\]\n]+)\]\(<?[A-Za-z]:[\\/][^\n)]*\)/g, '$1（外部资料，未随包分发）')
    .replace(/\[([^\]\n]+)\]\(https?:\/\/[^)\s]*(?:dingtalk\.com|tapd\.cn)[^)\s]*\)/gi,'$1（内部来源未随包分发）')
    .replace(/\b\d{12,}\b/g, id => name.endsWith('.md') ? '（原编号未随包分发）' : id)
    .replace(/TAPD\s+\d{12,}/gi, 'TAPD（原需求未随包分发）')
    .replace(/[A-Za-z]:[\\/]Project[\\/][\w.-]+/g, 'external-source')
    .replaceAll('.test-workbench/ask-core/run-eval.cjs', '外部问数钩子（不随包分发）')
    .replace(/\[([^\]\n]+)\]\(<?([^<>():\n#]+)(?:#[^)]*)?>?\)/g, (link, label, relative) => {
      const target = path.posix.join(path.posix.dirname(name), relative);
      return !files.has(target) && /^(?:docs\/(?:business-knowledge|testing|requirements)\/|projects\/market-system\/|test\/)/.test(target) ? `${label}（源码资料，未随包分发）` : link;
    });
  if (methods.includes(name) && /(?:[a-z]:[\\/](?:Project|Users)[\\/]|\b\d{12,}\b|\bBearer\s+[\w.-]{10,}|BEGIN [A-Z ]*PRIVATE KEY|(?:password|passwd|secret|access[_-]?token|cookie|账号|账户ID|业务ID|advertiser_id|account_id|project_id)["']?\s*[:=：]\s*["']?[\w.+@-]{5,})/i.test(portable)) {
    throw Error('REVIEW_PRIVATE_KNOWLEDGE:' + name);
  }
  if (portable !== original) write(name, portable);
}
const knowledge = checkAssets(root, files);
if (checkOnly) {
  console.log(JSON.stringify({checkOnly,files:files.size,knowledge},null,2));
  return;
}
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.mkdirSync(out); // A pre-existing directory could contain local state. Never merge it.
const manifest = [...files].map(([file, body]) => {
  const dest = path.join(out, file);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.writeFileSync(dest, body);
  return {file,sha256:crypto.createHash('sha256').update(body).digest('hex')};
});
fs.writeFileSync(path.join(out, 'release-manifest.json'), JSON.stringify({version:pkg.version,created_at:new Date().toISOString(),files:manifest},null,2));
console.log(JSON.stringify({directory:out,files:manifest.length},null,2));
