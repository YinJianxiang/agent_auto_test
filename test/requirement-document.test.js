'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { fetchRequirementDocument } = require('../tools/requirement-document');
const { fetchDingTalkDocument, normalizeMcpResult, parseDingTalkUrl, extractDingTalkUrls } = require('../tools/integrations/dingtalk');
const { startMockMcp } = require('../scripts/distribution/template/distribution/requirements-smoke.cjs');
const url = 'https://alidocs.dingtalk.com/i/nodes/testDoc';

test('DingTalk routing rejects other hosts and deduplicates node links', () => {
  assert.equal(parseDingTalkUrl(url), 'testDoc');
  assert.equal(parseDingTalkUrl('https://alidocs.dingtalk.com.evil/i/nodes/testDoc'), null);
  assert.deepEqual(extractDingTalkUrls(`${url}?x=1 ${url}#a`), [url]);
});

test('document reader performs MCP initialize and tool call with bundled SDK', async () => {
  const mock = await startMockMcp();
  try {
    const result = await fetchRequirementDocument(url, { env: { DINGTALK_MCP_URL: mock.url } });
    assert.equal(result.status, 'READY_FOR_CODEX');
    assert.equal(result.requirement_documents[0].meta.source, 'dingtalk_mcp');
    assert.match(result.requirement_documents[0].content, /\| Rule \| Expected \|/);
    assert.deepEqual(mock.calls.find(c => c.method === 'tools/call').params.arguments, { nodeId: 'testDoc', format: 'markdown' });
  } finally { mock.server.closeAllConnections(); await new Promise(resolve => mock.server.close(resolve)); }
});

test('TAPD linked documents are fetched once and keep independent sources', async () => {
  let calls = 0;
  const result = await fetchRequirementDocument('https://www.tapd.cn/tapd_fe/123/story/detail/456', {
    fetchTapd: async () => ({ title: 'Story', source: 'tapd', content: `${url}\n${url}` }),
    fetchDingTalk: async () => { calls++; return { title: 'Doc', source: 'dingtalk_mcp', content: '# Rules\n- one' }; },
  });
  assert.equal(calls, 1); assert.equal(result.status, 'READY_FOR_CODEX');
  assert.equal(result.requirement_documents.length, 2);
});

test('missing linked document cannot report complete acquisition or leak transport secrets', async () => {
  const result = await fetchRequirementDocument('https://www.tapd.cn/tapd_fe/123/story/detail/456', {
    fetchTapd: async () => ({ title: 'Story', content: url }),
    fetchDingTalk: async () => { throw Error('https://gateway/?key=SECRET'); },
  });
  assert.equal(result.status, 'PARTIAL'); assert.doesNotMatch(JSON.stringify(result), /SECRET/);
});

test('missing config, unsupported URL, and empty body report failure truthfully', async () => {
  const missing = await fetchRequirementDocument(url, { env: {} });
  assert.equal(missing.status, 'FAILED'); assert.match(missing.warnings[0], /DINGTALK_NOT_CONFIGURED/);
  assert.equal((await fetchRequirementDocument('https://example.com/doc')).status, 'UNSUPPORTED');
  assert.throws(() => normalizeMcpResult({ content: [{ type: 'text', text: 'permission denied' }] }), /DINGTALK_UNSTRUCTURED_RESPONSE/);
  assert.throws(() => normalizeMcpResult({ isError: true, content: [] }), /DINGTALK_REMOTE_ERROR/);
  assert.throws(() => normalizeMcpResult({ structuredContent: { markdown: '' } }), /EMPTY_OR_UNSUPPORTED/);
});

test('truncation and unreviewed images remain explicit evidence limitations', async () => {
  const result = await fetchRequirementDocument(url, { fetchDingTalk: async () => ({ content: '# Rules\n![prototype](https://example.com/a.png)', truncated: true }) });
  assert.equal(result.status, 'PARTIAL'); assert.ok(result.warnings.includes('DOCUMENT_TRUNCATED'));
  assert.ok(result.warnings.includes('IMAGE_LINKS_PRESERVED_NOT_VISUALLY_REVIEWED'));
});

test('existing HTTP bridge remains optional and does not require an external project', async () => {
  const server = http.createServer((req, res) => res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ title: '桥接文档', markdown: '# Rules' })));
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    const doc = await fetchDingTalkDocument(url, { env: { DINGTALK_DOC_BRIDGE_URL: `http://127.0.0.1:${server.address().port}` } });
    assert.equal(doc.title, '桥接文档'); assert.equal(doc.source, 'dingtalk_bridge');
  } finally { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); }
});
