'use strict';
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');
const root = path.resolve(__dirname, '../..');
function npmCli() {
  const choices = [process.env.npm_execpath, path.join(path.dirname(process.execPath), 'node_modules/npm/bin/npm-cli.js')];
  const found = choices.find(file => file && fs.existsSync(file));
  if (!found) throw Error('NPM_CLI_REQUIRED: run npm run package:dsh');
  return found;
}
const engine = JSON.parse(execFileSync(process.execPath, [path.join(__dirname, 'build.cjs')], { cwd: root, encoding: 'utf8', windowsHide: true })).directory;
const out = path.join(root, '.artifacts/releases', 'agent-auto-test-dsh-' + Date.now());
fs.mkdirSync(out, { recursive: true });
fs.cpSync(engine, path.join(out, 'engine'), { recursive: true });
fs.mkdirSync(path.join(out, 'lib'));
for (const file of ['index.mjs', 'runtime.cjs']) fs.copyFileSync(path.join(__dirname, 'plugin', file), path.join(out, 'lib', file));
for (const file of ['cordis.patch.yml', 'README.md']) fs.copyFileSync(path.join(__dirname, 'plugin', file), path.join(out, file));
const source = JSON.parse(fs.readFileSync(path.join(engine, 'package.json'), 'utf8'));
const lock = JSON.parse(fs.readFileSync(path.join(engine, 'package-lock.json'), 'utf8'));
const dependencies = Object.fromEntries(Object.keys(source.dependencies).map(name => {
  const version = lock.packages?.['node_modules/' + name]?.version;
  if (!version) throw Error('LOCKED_DEPENDENCY_REQUIRED:' + name);
  return [name, version];
}));
fs.writeFileSync(path.join(out, 'package.json'), JSON.stringify({
  name: '@agent-auto-test/dsh', version: source.version,
  description: 'Installable DeepSeek Harness business acceptance and smoke testing tools',
  type: 'module', main: './lib/index.mjs', exports: { '.': './lib/index.mjs', './cordis.patch.yml': './cordis.patch.yml', './package.json': './package.json' },
  files: ['lib', 'engine', 'cordis.patch.yml', 'README.md'], engines: { node: '>=24' },
  dsh: { bundle: { patch: './cordis.patch.yml' } }, dependencies,
}, null, 2) + '\n');
const result = JSON.parse(execFileSync(process.execPath, [npmCli(), 'pack', '--json', '--ignore-scripts', '--pack-destination', out], { cwd: out, encoding: 'utf8', windowsHide: true }))[0];
// npm pack has its own exclusion rules. Check its output, not just the staging directory.
const manifest = JSON.parse(fs.readFileSync(path.join(engine, 'release-manifest.json'), 'utf8'));
const expected = new Set(['package.json', 'README.md', 'cordis.patch.yml', 'lib/index.mjs', 'lib/runtime.cjs', 'engine/release-manifest.json', ...manifest.files.map(x => 'engine/' + x.file)]);
for (const file of result.files) if (!expected.delete(file.path)) throw Error('UNEXPECTED_PLUGIN_CONTENT:' + file.path);
if (expected.size) throw Error('INCOMPLETE_PLUGIN_CONTENT:' + [...expected].join(','));
const archive = path.join(out, result.filename), sha256 = crypto.createHash('sha256').update(fs.readFileSync(archive)).digest('hex');
fs.writeFileSync(archive + '.sha256', sha256 + '  ' + result.filename + '\n');
console.log(JSON.stringify({ directory: out, archive, sha256, package: '@agent-auto-test/dsh', version: source.version, files: result.files.length, engine }, null, 2));
