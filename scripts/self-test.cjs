'use strict';
// CLI subprocesses do not necessarily inherit node --test. Give them their own
// project root too, without the operator's .env, registry, workbench or output.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const root = path.resolve(__dirname, '..');
const files = process.argv.slice(2).map(arg => arg.replaceAll('\\', '/'));
for (const file of files) {
  if (!/^test\/[\w.-]+\.test\.js$/.test(file)) throw Error('Expected test/<name>.test.js');
}

const temp = fs.realpathSync(os.tmpdir());
const relative = path.relative(fs.realpathSync(root), temp);
if (!path.isAbsolute(relative) && relative !== '..' && !relative.startsWith('..' + path.sep)) {
  throw Error('Self-test requires a system temp location outside the project');
}
const dir = fs.mkdtempSync(path.join(temp, 'aat-'));
try {
  for (const name of ['package.json', 'package-lock.json', 'requirements.txt', 'test-workbench.yaml',
    'tools', 'core', 'docs', 'skills', 'test', 'environments', 'projects', 'ops-tools',
    'scripts/distribution', 'scripts/create-drama-fixture-task.js']) {
    fs.cpSync(path.join(root, name), path.join(dir, name), {
      recursive: true,
      filter(source) {
        const base = path.basename(source);
        if (base.startsWith('.') && base !== '.env.example') return false;
        if (/^(node_modules|__pycache__|output|local|secrets)$/i.test(base)) return false;
        if (fs.lstatSync(source).isSymbolicLink()) throw Error('Unexpected test source link: ' + source);
        return true;
      },
    });
  }
  fs.mkdirSync(path.join(dir, '.test-workbench'));
  const env = { NODE_PATH: path.join(root, 'node_modules'), GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: path.join(dir, 'empty.gitconfig'), PYTHONDONTWRITEBYTECODE: '1' };
  for (const key of ['PATH', 'PATHEXT', 'SystemRoot', 'ComSpec', 'WINDIR', 'TEMP', 'TMP', 'TMPDIR',
    'HOME', 'USERPROFILE', 'LOCALAPPDATA', 'APPDATA', 'LANG', 'TZ', 'PYTHON', 'PLAYWRIGHT_BROWSERS_PATH']) {
    if (process.env[key]) env[key] = process.env[key];
  }
  const result = spawnSync(process.execPath, ['--test', '--test-isolation=none',
    ...(files.length ? files : ['test/*.test.js'])], { cwd: dir, env, stdio: 'inherit', windowsHide: true });
  if (result.error) throw result.error;
  process.exitCode = result.status ?? 1;
} finally {
  if (path.dirname(dir) !== temp || !/^aat-\w{6}$/.test(path.basename(dir)) || fs.realpathSync(dir) !== dir)
    throw Error('Unsafe self-test cleanup: ' + dir);
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
}
