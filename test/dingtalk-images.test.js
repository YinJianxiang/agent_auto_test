'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path');
const CFB = require('xlsx').CFB;
const { exportedImages } = require('../tools/docx-image-assets');
const { documentImageReader } = require('../tools/integrations/dingtalk-images');
const { fetchRequirementDocument } = require('../tools/requirement-document');
const { fetchDingTalkDocument } = require('../tools/integrations/dingtalk');
const src = n => `https://alidocs.dingtalk.com/core/api/resources/img/image${n}`;
const raw = ['root', {}, ['p', {}, 'Before & first'], ['img', { src: src(1) }], ['p', {}, 'Between'], ['img', { src: src(2) }]];
function png(n) { const b = Buffer.alloc(24, n); Buffer.from([137,80,78,71,13,10,26,10]).copy(b); return b; }
function docx({ swapped = false, differentText = false, target = 'media/one.png', external = false } = {}) {
  const c = CFB.utils.cfb_new();
  CFB.utils.cfb_add(c, 'word/document.xml', Buffer.from(`<w:document><w:t>${differentText ? 'Changed' : 'Before &amp; first'}</w:t><a:blip r:embed="${swapped ? 'two' : 'one'}"/><w:t>Between</w:t><a:blip r:embed="${swapped ? 'one' : 'two'}"/></w:document>`));
  CFB.utils.cfb_add(c, 'word/_rels/document.xml.rels', Buffer.from(`<Relationships><Relationship Id="one" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="${target}" ${external ? 'TargetMode="External"' : ''}/><Relationship Id="two" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/two.png"/></Relationships>`));
  CFB.utils.cfb_add(c, 'word/media/one.png', png(1)); CFB.utils.cfb_add(c, 'word/media/two.png', png(2));
  return CFB.write(c, { type: 'buffer', fileType: 'zip', compression: true });
}
function directory(t) {
  const dir = fs.mkdtempSync(path.join(process.cwd(), '.test-workbench', 'image-adapter-test-'));
  t.after(() => fs.rmSync(dir, { force: true, recursive: true })); return dir;
}
function exporting(bytes, observed = []) {
  return async (argv, options) => {
    observed.push({ argv, profile: options.profile });
    const output = argv[argv.indexOf('--output') + 1];
    fs.writeFileSync(path.resolve(options.cwd, output), bytes);
    return { ok: true, status: 'success', complete: true, data: { localPath: output, sizeBytes: bytes.length } };
  };
}

test('exported images align with source text and document relationships rather than ZIP filename order', () => {
  const images = exportedImages(docx(), raw);
  assert.deepEqual(images.map(i => i.url), [src(1), src(2)]);
  assert.deepEqual(images.map(i => i.bytes), [png(1), png(2)]);
  assert.deepEqual(exportedImages(docx({ swapped: true }), raw).map(i => i.bytes), [png(2), png(1)]);
  assert.throws(() => exportedImages(docx({ differentText: true }), raw), /SOURCE_MISMATCH/);
  assert.throws(() => exportedImages(docx(), ['root', {}, ['img', { src: src(1) }]]), /SOURCE_MISMATCH/);
});

test('export parser refuses external relationships, traversal, corrupt archives and expansion limits', () => {
  assert.throws(() => exportedImages(docx({ external: true }), raw), /SOURCE_MISMATCH/);
  assert.throws(() => exportedImages(docx({ target: '../other.png' }), raw), /INVALID_IMAGE_PATH/);
  assert.throws(() => exportedImages(Buffer.from('invalid'), raw), /INVALID_ARCHIVE/);
  assert.throws(() => exportedImages(docx(), raw, { maxPartBytes: 10 }), /TOO_LARGE/);
});

test('same-profile authorized export replaces anonymous requests, retains provenance and stays unreviewed', async t => {
  const dir = directory(t), observed = [];
  const readImage = documentImageReader('resolved-node', raw, { profile: 'test-profile', runDws: exporting(docx(), observed) });
  const result = await fetchRequirementDocument('https://alidocs.dingtalk.com/i/nodes/root', {
    assetDir: dir, fetchDingTalk: async () => ({ content: `![one](${src(1)})\n![two](${src(2)})`, read_image: readImage }),
    fetchAsset: async () => { assert.fail('Protected images must not use anonymous HTTP'); },
  });
  assert.equal(observed.length, 1); assert.equal(observed[0].profile, 'test-profile');
  assert.ok(result.assets.every(a => a.status === 'downloaded' && a.review_status === 'pending'));
  assert.deepEqual(result.assets.map(a => fs.readFileSync(a.file)), [png(1), png(2)]);
  assert.equal(result.assets[0].provenance.kind, 'dingtalk-authorized-docx-export');
  assert.equal(result.analysis_readiness.assets.status, 'DOWNLOADED_NOT_REVIEWED');
});

test('export failures are cached once per document, preserve text and never downgrade to anonymous fetch', async t => {
  const dir = directory(t); let calls = 0;
  const reader = documentImageReader('node', raw, { profile: 'test', runDws: async () => { calls++; throw Object.assign(Error('SECRET'), { code: 'DINGTALK_PERMISSION_DENIED' }); } });
  const result = await fetchRequirementDocument('https://alidocs.dingtalk.com/i/nodes/root', { assetDir: dir,
    fetchDingTalk: async () => ({ content: `![one](${src(1)})\n![two](${src(2)})`, read_image: reader }),
    fetchAsset: async () => assert.fail('No anonymous fallback'),
  });
  assert.equal(calls, 1); assert.equal(result.requirement_documents[0].status, 'FETCHED');
  assert.ok(result.assets.every(a => a.status === 'failed' && a.error === 'ASSET_DINGTALK_PERMISSION_DENIED'));
  assert.doesNotMatch(JSON.stringify(result), /SECRET/);
});

test('DWS reader wires the resolved dlink node and selected profile into its image export', async t => {
  const dir = directory(t), exported = [], seen = [];
  const runDws = async (args, options) => {
    seen.push(args);
    if (args[0] === 'profile') return { profiles: [{ isOrgCurrent: true, profile: 'chosen' }] };
    if (args[0] === 'drive') return { result: { extension: args[3] === 'root' ? 'dlink' : 'adoc' } };
    if (args[1] === 'info') return { result: { linkSourceInfo: { nodeId: 'resolved' } } };
    if (args[1] === '+fetch') return { jsonml: raw };
    if (args[1] === '+export') return exporting(docx(), exported)(args, options);
    assert.fail('Unexpected command');
  };
  const source = await fetchDingTalkDocument('https://alidocs.dingtalk.com/i/nodes/root', { runDws, env: {}, cwd: process.cwd() });
  assert.equal(typeof source.read_image, 'function');
  const image = await source.read_image({ original_url: src(1) }, dir);
  assert.deepEqual(image.bytes, png(1)); assert.equal(exported[0].profile, 'chosen');
  assert.equal(exported[0].argv[3], 'resolved');
});
