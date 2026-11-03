'use strict';
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const path = require('node:path');
const os = require('node:os');
async function smoke() {
  const root = require('node:fs').existsSync(path.resolve(__dirname, '../tools/requirement-document.js')) ? path.resolve(__dirname, '..') : path.resolve(__dirname, '../../../..');
  const { fetchRequirementDocument } = require(path.join(root, 'tools/requirement-document'));
  const env = { ...process.env, DINGTALK_CLI_PATH: path.join(__dirname, 'dws-fixture.cjs'), DINGTALK_CLI_PROFILE: 'fixture:reader' };
  const url = 'https://alidocs.dingtalk.com/i/nodes/portableFixture';
  const result = await fetchRequirementDocument(url, { env });
  assert.equal(result.status, 'READY_FOR_CODEX');
  assert.match(result.requirement_documents[0].content, /<table>/);
  assert.equal(result.requirement_documents[0].meta.source, 'dingtalk_cli');
  assert.equal(result.requirement_documents[0].meta.sha256.length, 64);
  assert.equal(result.analysis_readiness.status, 'NEEDS_REVIEW');
  const cli = JSON.parse(execFileSync(process.execPath, [path.join(root, 'tools/requirement-cli.js'), 'fetch', '--url', url], { cwd: os.tmpdir(), env, encoding: 'utf8' }));
  assert.equal(cli.status, 'READY_FOR_CODEX');
  console.log(JSON.stringify({ status: 'PASS', provider: 'local-cli-fixture', cli: 'PASS', cwd: 'outside-release', real_dingtalk_verified: false }));
}
if (require.main === module) smoke().catch(e => { console.error(e.message); process.exitCode = 1; });
module.exports = { smoke };
