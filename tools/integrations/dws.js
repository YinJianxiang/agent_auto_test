'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { execFile } = require('node:child_process');

class DwsError extends Error {
  constructor(code) { super(code); this.code = code; }
}

// Resolve npm's Windows installation to its native executable. Never put
// document text, names or paths through cmd.exe/PowerShell interpolation.
function executable(env = process.env) {
  const configured = env.DINGTALK_CLI_PATH;
  const candidates = configured ? [configured] : (env.PATH || env.Path || '').split(path.delimiter).flatMap(dir =>
    process.platform === 'win32'
      ? [path.join(dir, 'dws.exe'), path.join(dir, 'node_modules/dingtalk-workspace-cli/vendor/dws.exe')]
      : [path.join(dir, 'dws')]);
  const file = candidates.find(p => p && fs.existsSync(p) && fs.statSync(p).isFile());
  if (!file || /\.(cmd|bat|ps1)$/i.test(file)) throw new DwsError('DINGTALK_CLI_NOT_FOUND');
  return path.resolve(file);
}

function errorCode(payload) {
  const e = payload?.error || payload || {};
  const value = JSON.stringify(e);
  if (/confirmation_required/i.test(value)) return 'DINGTALK_CONFIRMATION_REQUIRED';
  if (/401|unauthorized|authentication|not.logged|未登录|认证失败/i.test(value)) return 'DINGTALK_AUTH_FAILED';
  if (/403|forbidden|permission.denied|无权限|权限不足/i.test(value)) return 'DINGTALK_PERMISSION_DENIED';
  if (/404|not.found|文档不存在/i.test(value)) return 'DINGTALK_DOCUMENT_NOT_FOUND';
  if (/429|rate.limit/i.test(value)) return 'DINGTALK_RATE_LIMITED';
  return 'DINGTALK_CLI_CALL_FAILED';
}

async function runDws(argv, options = {}) {
  const env = options.env || process.env;
  const seconds = Number(env.REQUIREMENT_FETCH_TIMEOUT_SEC || 60);
  const timeout = Math.max(5, Number.isFinite(seconds) ? seconds : 60) * 1000;
  const args = [...argv, '--format', 'json'];
  if (options.profile) args.push('--profile', options.profile);
  return new Promise((resolve, reject) => {
    const file = executable(env);
    const isScript = /\.(cjs|js)$/i.test(file);
    execFile(isScript ? process.execPath : file, isScript ? [file, ...args] : args, { env: { ...process.env, ...env }, cwd: options.cwd,
      timeout, maxBuffer: 32 * 1024 * 1024, windowsHide: true, encoding: 'utf8' }, (error, stdout, stderr) => {
      let payload;
      try { payload = JSON.parse((error ? stderr || stdout : stdout).replace(/^\uFEFF/, '')); }
      catch { return reject(new DwsError(error?.killed ? 'DINGTALK_TIMEOUT' : error?.code === 'ENOENT' ? 'DINGTALK_CLI_NOT_FOUND' : 'DINGTALK_UNSTRUCTURED_RESPONSE')); }
      if (error || payload?.error || payload?.success === false || payload?.ok === false) return reject(new DwsError(errorCode(payload)));
      resolve(payload);
    });
  });
}

async function selectProfile(options = {}) {
  const env = options.env || process.env;
  if (env.DINGTALK_CLI_PROFILE) return env.DINGTALK_CLI_PROFILE;
  const result = await (options.runDws || runDws)(['profile', 'list'], options);
  const profiles = (result.profiles || []).filter(p => p.isOrgCurrent === true);
  if (profiles.length !== 1 || !profiles[0].profile) throw new DwsError('DINGTALK_PROFILE_REQUIRED');
  return profiles[0].profile;
}
module.exports = { runDws, selectProfile, executable, DwsError, errorCode };
