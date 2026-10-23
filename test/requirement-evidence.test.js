'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { evidenceInventory, downloadAsset, sha256 } = require('../tools/requirement-evidence');
const { fetchRequirementDocument } = require('../tools/requirement-document');
const { normalizeMcpResult, classifyDingTalkError } = require('../tools/integrations/dingtalk');
const url = 'https://alidocs.dingtalk.com/i/nodes/root';

test('recursive linked documents are deduplicated even across cycles, with parent provenance', async () => {
  const calls = [];
  const result = await fetchRequirementDocument(url, { fetchDingTalk: async link => {
    calls.push(link); return { content: link === url ? '# Root\nhttps://alidocs.dingtalk.com/i/nodes/child' : '# Child\n' + url };
  } });
  assert.equal(calls.length, 2); assert.equal(result.status, 'READY_FOR_CODEX');
  assert.equal(result.requirement_documents[1].parent_id, 'document-1');
  assert.equal(result.requirement_documents[0].meta.sha256.length, 64);
  assert.equal(result.analysis_readiness.automatic_rule_confirmation, false);
});

test('linked document count and depth limits cannot produce complete status', async () => {
  const result = await fetchRequirementDocument(url, { maxDocuments: 1, fetchDingTalk: async () => ({ content: 'https://alidocs.dingtalk.com/i/nodes/child' }) });
  assert.equal(result.status, 'PARTIAL'); assert.equal(result.analysis_readiness.status, 'NEEDS_REVIEW');
  assert.ok(result.warnings.includes('LINKED_DOCUMENT_LIMIT_REACHED'));
});

test('MCP pagination and truncation at multiple levels stay explicitly partial', () => {
  for (const payload of [{ content: '# Rule', meta: { truncated: true } }, { data: { markdown: '# Rule', nextCursor: 'next' } }, { content: '# Rule', hasMore: true }]) {
    assert.equal(normalizeMcpResult({ structuredContent: payload }).truncated, true);
  }
  assert.equal(normalizeMcpResult({ content: [{ type: 'text', text: '{"content":"# Rule"}' }], _meta: { truncated: true } }).truncated, true);
});

test('evidence preserves tables, diagrams, images, attachments and precise line references', () => {
  const content = '# Rule\n| A | B |\n|---|---|\n| 1 | 2 |\n```mermaid\nA-->B\n```\n![mock](https://img.alicdn.com/a.png?key=secret)\n[file](https://static.dingtalk.com/a.pdf)';
  const inventory = evidenceInventory(content, 'd1');
  assert.equal(inventory.fragments.filter(f => f.kind === 'table-row').length, 3);
  const diagram = inventory.fragments.find(f => f.kind === 'diagram');
  assert.deepEqual([diagram.line_start, diagram.line_end], [5, 7]);
  assert.equal(inventory.assets[0].line, 8); assert.doesNotMatch(inventory.assets[0].url, /secret/);
  assert.equal(inventory.assets[1].kind, 'attachment');
  assert.equal(diagram.sha256, sha256('```mermaid\nA-->B\n```'));
});

test('downloaded image has hash and source but never becomes visually reviewed', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'requirement-asset-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const bytes = Buffer.alloc(24); Buffer.from([137,80,78,71,13,10,26,10]).copy(bytes);
  const result = await fetchRequirementDocument(url, { assetDir: dir, fetchDingTalk: async () => ({ content: '![prototype](https://img.alicdn.com/a.png?signature=secret)' }), fetchAsset: async () => new Response(bytes) });
  const asset = result.assets[0]; assert.equal(asset.status, 'downloaded'); assert.equal(asset.review_status, 'pending');
  assert.equal(asset.sha256, sha256(fs.readFileSync(asset.file))); assert.equal(result.analysis_readiness.status, 'NEEDS_REVIEW');
  assert.equal(result.requirement_documents[0].meta.sha256, sha256(result.requirement_documents[0].content));
});

test('downloads reject unsafe hosts, invalid images, size overflow and redirected private URLs', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'requirement-reject-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const asset = { original_url: 'https://img.alicdn.com/a.png', kind: 'image' };
  assert.equal((await downloadAsset({ ...asset, original_url: 'http://127.0.0.1/a.png' }, dir)).error, 'ASSET_UNSUPPORTED_URL');
  assert.equal((await downloadAsset(asset, dir, { fetchAsset: async () => new Response('<html>login</html>') })).error, 'ASSET_INVALID_IMAGE');
  assert.equal((await downloadAsset(asset, dir, { maxAssetBytes: 4, fetchAsset: async () => new Response('too large') })).error, 'ASSET_TOO_LARGE');
  assert.equal((await downloadAsset(asset, dir, { fetchAsset: async () => new Response(null, { status: 302, headers: { location: 'https://127.0.0.1/a' } }) })).error, 'ASSET_HOST_NOT_ALLOWED');
});

test('failed asset and unread attachments remain pending instead of blocking usable text or passing analysis', async () => {
  const result = await fetchRequirementDocument(url, { fetchDingTalk: async () => ({ content: '[file](https://static.dingtalk.com/a.pdf)' }) });
  assert.equal(result.status, 'READY_FOR_CODEX'); assert.equal(result.analysis_readiness.status, 'NEEDS_REVIEW');
  assert.ok(result.warnings.includes('ATTACHMENTS_REQUIRE_CONTENT_REVIEW'));
  assert.equal(result.assets[0].status, 'not-fetched');
});

test('version comparison identifies changed text, unavailable documents and unchanged sources', async () => {
  const previous = await fetchRequirementDocument(url, { fetchDingTalk: async () => ({ content: '# A' }) });
  const unchanged = await fetchRequirementDocument(url, { previous, fetchDingTalk: async () => ({ content: '# A' }) });
  const changed = await fetchRequirementDocument(url, { previous, fetchDingTalk: async () => ({ content: '# B' }) });
  assert.equal(unchanged.changes[0].status, 'unchanged'); assert.equal(changed.changes[0].status, 'changed');
  const failed = await fetchRequirementDocument(url, { previous, fetchDingTalk: async () => { throw Error('no access'); } });
  assert.equal(failed.changes[0].status, 'unavailable');
});

test('expiring media signatures do not produce false requirement revisions', async () => {
  const previous = await fetchRequirementDocument(url, { fetchDingTalk: async () => ({ content: '![image](https://img.alicdn.com/a.png?Expires=1&Signature=old)' }) });
  const current = await fetchRequirementDocument(url, { previous, fetchDingTalk: async () => ({ content: '![image](https://img.alicdn.com/a.png?Expires=2&Signature=new)' }) });
  assert.equal(current.changes[0].status, 'unchanged');
  assert.notEqual(current.requirement_documents[0].meta.sha256, previous.requirement_documents[0].meta.sha256);
});

test('permissions, authentication, timeout, and missing config have actionable explanations without raw exceptions', async () => {
  assert.equal(classifyDingTalkError({ status: 403 }), 'DINGTALK_PERMISSION_DENIED');
  assert.equal(classifyDingTalkError({ status: 401 }), 'DINGTALK_AUTH_FAILED');
  assert.equal(classifyDingTalkError({ message: 'Error POSTing to endpoint (HTTP 403): https://host/?key=SECRET' }), 'DINGTALK_PERMISSION_DENIED');
  assert.equal(classifyDingTalkError({ message: 'request timeout at https://host/?key=SECRET' }), 'DINGTALK_TIMEOUT');
  assert.throws(() => normalizeMcpResult({ isError: true, content: [{ type: 'text', text: 'permission denied: key=SECRET' }] }), /DINGTALK_PERMISSION_DENIED/);
  const result = await fetchRequirementDocument(url, { env: {} });
  assert.match(result.requirement_documents[0].error_detail.message, /当前项目/);
  assert.doesNotMatch(JSON.stringify(result), /SECRET/);
});
