'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { writeDocument, sha256File } = require('../tools/common');
const { runtimeVersion } = require('../tools/runtime-version');
const { safeUrl } = require('../tools/failure-evidence');
test('release identity detects engine replacement while user environment configuration can change', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'runtime-version-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const engine = path.join(dir, 'tools/sample.json'), env = path.join(dir, 'environments/test.json');
  writeDocument(engine, { version: 1 }); writeDocument(env, { baseURL: 'https://example.test' });
  writeDocument(path.join(dir, 'release-manifest.json'), { version: 'test', files: [engine, env].map(file => ({ file: path.relative(dir, file).replaceAll('\\', '/'), sha256: sha256File(file) })) });
  assert.equal(runtimeVersion(dir).mode, 'release');
  writeDocument(env, { baseURL: 'https://other.test' });
  assert.equal(runtimeVersion(dir).mode, 'release');
  writeDocument(engine, { version: 2 });
  assert.throws(() => runtimeVersion(dir), /RELEASE_ENGINE_CHANGED/);
});
test('diagnostic URL strips credentials, query secrets and hash query values', () => {
  assert.equal(safeUrl('https://user:secret@example.test/app?token=secret#/list?access_token=secret'), 'https://example.test/app#/list');
  assert.equal(safeUrl('data:text/html,secret'), 'data:[REDACTED]');
});

test('failure DOM removes password fields, input values, storage scripts and arbitrary attributes', async t => {
  const browser = await require('playwright').chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  await page.setContent('<html data-secret="ROOTSECRET"><body><h1>Target</h1><input value="FORMSECRET"><input type="password" value="PASSSECRET"><textarea>TEXTSECRET</textarea><script>localStorage.secret="SCRIPTSECRET"</script><div data-token="ATTRSECRET">Landmark</div></body></html>');
  const snapshot = await require('../tools/failure-evidence').captureFailure(page, []);
  assert.match(snapshot.dom, /Landmark/);
  for (const secret of ['ROOTSECRET','FORMSECRET','PASSSECRET','TEXTSECRET','SCRIPTSECRET','ATTRSECRET']) assert.ok(!snapshot.dom.includes(secret));
});
