'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { jsonmlContent, normalizeCliResult } = require('../tools/integrations/dingtalk');
const { fetchRequirementDocument } = require('../tools/requirement-document');
const { contentRevisionHash } = require('../tools/requirement-evidence');

const leaf = (text, attrs = {}) => ['span', { 'data-type': 'leaf', ...attrs }, text];
// Sanitized structure of the affected requirement row: retain source formatting, not business IDs.
const deletedRow = ['root', {}, ['table', {}, ['tr', {},
  ['tc', {}, ['p', {}, leaf('创建记录列表页', { strike: true })]],
  ['tc', {}, ['p', {}, ['span', { 'data-type': 'text' }, leaf('新增【内容类型】筛选项', { strike: true })]],
    ['p', {}, leaf('短剧', { strike: true })], ['p', {}, leaf('书籍', { strike: true })],
    ['p', {}, leaf('列表区新增【内容类型】字段', { strike: true })]]]]];

test('JSONML leaf deletion survives inside tables and source text is retained', () => {
  const result = jsonmlContent(deletedRow);
  for (const text of ['创建记录列表页', '新增【内容类型】筛选项', '短剧', '书籍', '列表区新增【内容类型】字段']) {
    assert.ok(result.content.includes(`<del>${text}</del>`));
  }
  assert.match(result.content, /<td rowspan="1" colspan="1"><p><del>/);
  assert.equal(result.hasStrikethrough, true);
  assert.deepEqual(result.unsupported, []);
});

test('deletion tags and partial paragraph deletion preserve active text', () => {
  for (const tag of ['s', 'del', 'strike']) {
    const result = jsonmlContent(['p', {}, '保留要求：', [tag, {}, '旧要求'], '；新要求']);
    assert.equal(result.content, '保留要求：<del>旧要求</del>；新要求');
    assert.equal(result.hasStrikethrough, true);
    assert.deepEqual(result.unsupported, []);
  }
});

test('parent strike is inherited while explicit false clears it in a child', () => {
  const result = jsonmlContent(['p', { strike: true }, leaf('旧要求'),
    leaf('仍有效', { strike: false }), ['span', {}, leaf('也是旧要求')]]);
  assert.equal(result.content, '<del>旧要求</del>仍有效<del>也是旧要求</del>');
});

test('deleted text is HTML escaped and false or empty strike does not raise a warning', () => {
  assert.equal(jsonmlContent(['p', {}, leaf('<条件>&', { strike: true })]).content,
    '<del>&lt;条件&gt;&amp;</del>');
  const result = jsonmlContent(['p', {}, leaf('有效', { strike: false }), leaf('', { strike: true })]);
  assert.equal(result.content, '有效');
  assert.equal(result.hasStrikethrough, false);
});

test('normalization flags deletion for review without claiming requirement cancellation', async () => {
  const source = normalizeCliResult({ content: { jsonml: deletedRow } });
  assert.equal(source.raw_jsonml, deletedRow);
  assert.ok(source.review_items.some(r => r.kind === 'strikethrough' && r.status === 'pending'));
  const result = await fetchRequirementDocument('https://alidocs.dingtalk.com/i/nodes/testDoc', {
    fetchDingTalk: async () => source,
  });
  assert.equal(result.status, 'READY_FOR_CODEX');
  assert.equal(result.analysis_readiness.status, 'NEEDS_REVIEW');
  assert.ok(result.review_items.some(r => r.kind === 'strikethrough' && r.document_id === 'document-1'));
  assert.ok(result.requirement_documents[0].fragments.some(f => f.text.includes('<del>')));
  assert.equal(normalizeCliResult({ content: { jsonml: ['p', {}, '正常要求'] } }).review_items.length, 0);
});

test('a deletion-only edit changes the existing content revision hash', () => {
  const active = jsonmlContent(['p', {}, leaf('要求')]).content;
  const deleted = jsonmlContent(['p', {}, leaf('要求', { strike: true })]).content;
  assert.notEqual(contentRevisionHash(active), contentRevisionHash(deleted));
});
