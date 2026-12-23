'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { fetchRequirementDocument } = require('../tools/requirement-document');
const { fetchDingTalkDocument, normalizeCliResult, parseDingTalkUrl, extractDingTalkUrls } = require('../tools/integrations/dingtalk');
const fixture = path.resolve('scripts/distribution/template/distribution/dws-fixture.cjs');
const url = 'https://alidocs.dingtalk.com/i/nodes/testDoc';

test('embedded links recurse, deduplicate cycles, and keep unresolved references pending', async () => {
  const linked = 'https://alidocs.dingtalk.com/i/nodes/linked';
  const mapped = 'https://alidocs.dingtalk.com/i/nodes/mapped';
  const calls = [];
  const tag = (uuid, target) => ['tag', { uuid, metadata: {
    type: 'application/x-alidocs-plugin-attachment', id: 'resource-' + uuid, url: target,
  } }];
  const result = await fetchRequirementDocument(url, {
    referenceLinks: { 'resource-mapping': mapped },
    fetchDingTalk: async link => {
      calls.push(link);
      return normalizeCliResult({ jsonml: ['root', ['p', 'Body'], ...(link === url
        ? [tag('direct', linked), tag('mapping'), tag('unresolved')]
        : [tag('cycle-' + calls.length, url)])] });
    },
  });
  assert.deepEqual(calls, [url, linked, mapped]);
  assert.equal(result.requirement_documents[2].parent_id, 'document-1');
  assert.ok(result.embedded_links.some(link => link.block_id === 'direct' && link.target_document_id === 'document-2'));
  const pending = result.review_items.filter(item => item.kind === 'embedded-reference');
  assert.deepEqual(pending.map(item => item.block_id), ['unresolved']);
  assert.ok(pending[0].line > 0);
});

test('DingTalk routing rejects other hosts and deduplicates node links', () => {
  assert.equal(parseDingTalkUrl(url), 'testDoc');
  assert.equal(parseDingTalkUrl('https://alidocs.dingtalk.com.evil/i/nodes/testDoc'), null);
  assert.deepEqual(extractDingTalkUrls(`${url}?x=1 ${url}#a`), [url]);
});

test('document reader invokes the CLI process and preserves native JSONML tables', async () => {
  const result = await fetchRequirementDocument(url, { env: { DINGTALK_CLI_PATH: fixture } });
  assert.equal(result.status, 'READY_FOR_CODEX');
  assert.equal(result.requirement_documents[0].meta.source, 'dingtalk_cli');
  assert.match(result.requirement_documents[0].content, /<table>/);
  assert.ok(result.review_items.some(r => r.kind === 'table-row'));
});

test('TAPD linked documents are fetched once and keep independent sources', async () => {
  let calls = 0;
  const result = await fetchRequirementDocument('https://www.tapd.cn/tapd_fe/123/story/detail/456', {
    fetchTapd: async () => ({ title: 'Story', source: 'tapd', content: `${url}\n${url}` }),
    fetchDingTalk: async () => { calls++; return { title: 'Doc', source: 'dingtalk_cli', content: '# Rules\n- one' }; },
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
  assert.equal(missing.status, 'FAILED'); assert.match(missing.warnings[0], /DINGTALK_CLI_NOT_FOUND/);
  assert.equal((await fetchRequirementDocument('https://example.com/doc')).status, 'UNSUPPORTED');
  assert.throws(() => normalizeCliResult({ content: [] }), /EMPTY_OR_UNSUPPORTED/);
  assert.throws(() => normalizeCliResult({ error: { message: 'permission denied' } }), /DINGTALK_PERMISSION_DENIED/);
  assert.throws(() => normalizeCliResult({ content: { markdown: '' } }), /EMPTY_OR_UNSUPPORTED/);
});

test('truncation and unreviewed images remain explicit evidence limitations', async () => {
  const result = await fetchRequirementDocument(url, { fetchDingTalk: async () => ({ content: '# Rules\n![prototype](https://example.com/a.png)', truncated: true }) });
  assert.equal(result.status, 'PARTIAL'); assert.ok(result.warnings.includes('DOCUMENT_TRUNCATED'));
  assert.ok(result.warnings.includes('IMAGE_LINKS_PRESERVED_NOT_VISUALLY_REVIEWED'));
});
