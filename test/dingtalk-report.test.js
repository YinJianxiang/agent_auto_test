'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { ROOT, writeDocument } = require('../tools/common');
const { notifyDingTalkReport, portableReport, receipt } = require('../tools/dingtalk-report');
const { normalizeCliResult, fetchDingTalkDocument } = require('../tools/integrations/dingtalk');

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(ROOT, '.test-workbench/dws-test-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const run = path.join(dir, 'run.yaml');
  writeDocument(run, { run_id: 'RUN-OFFLINE', status: 'completed' });
  fs.writeFileSync(path.join(dir, 'report.md'), '# 测试结果\n\n本次结果：失败\n');
  return { dir, run, env: { DINGTALK_CLI_PROFILE: 'fixture:reader', DINGTALK_REPORT_TO: '唯一测试收件人' } };
}

test('native CLI nested file receipt and conversationId alias retain delivery evidence', () => {
  assert.equal(receipt({ ok: true, result: { success: true, result: { openTaskId: 'file-task' } }, sendReceipt: { openTaskId: 'file-task' } }).openTaskId, 'file-task');
  assert.equal(receipt({ deliveryStatus: 'delivered', conversationId: 'conversation', openMessageId: 'message' }).status, 'delivered');
});

test('report delivery sends summary and attachment once, verifies task receipts', async t => {
  const f = fixture(t), calls = [];
  const call = async argv => {
    calls.push(argv);
    return argv[1] === '+messages-send' ? { openTaskId: 'task-' + calls.length } : { result: { openMessageId: 'message', openConversationId: 'conversation' } };
  };
  const one = await notifyDingTalkReport(f.run, { env: f.env, runDws: call });
  assert.equal(one.status, 'delivered');
  assert.equal(calls.filter(a => a[1] === '+messages-send').length, 2);
  assert.ok(calls[0].includes('--yes'));
  assert.ok(calls[0].includes('--idempotency-key'));
  assert.equal(calls[2][calls[2].indexOf('--file') + 1].startsWith('.test-workbench'), true);
  const two = await notifyDingTalkReport(f.run, { env: f.env, runDws: call });
  assert.equal(two.status, 'delivered'); assert.equal(calls.length, 4);
});

test('unknown delivery is queried on resume without resending or sending later parts', async t => {
  const f = fixture(t), calls = [];
  const call = async argv => { calls.push(argv); return argv[1] === '+messages-send' ? { openTaskId: 'pending-task' } : { success: true }; };
  assert.equal((await notifyDingTalkReport(f.run, { env: f.env, runDws: call })).status, 'unknown');
  assert.equal((await notifyDingTalkReport(f.run, { env: f.env, runDws: call })).status, 'unknown');
  assert.equal(calls.filter(a => a[1] === '+messages-send').length, 1);
  assert.equal(calls.filter(a => a[1] === '+messages-query-send-status').length, 2);
});

test('transport failure is redacted and cannot cause an automatic resend', async t => {
  const f = fixture(t); let sends = 0;
  const options = { env: f.env, runDws: async () => { sends++; throw Error('token=SECRET'); } };
  const result = await notifyDingTalkReport(f.run, options);
  assert.equal(result.status, 'unknown');
  assert.doesNotMatch(JSON.stringify(result), /SECRET/);
  await notifyDingTalkReport(f.run, options);
  assert.equal(sends, 1);
  assert.equal(fs.existsSync(f.run), true);
});

test('missing recipient does not invoke the CLI', async t => {
  const f = fixture(t);
  const result = await notifyDingTalkReport(f.run, { env: {}, runDws: () => assert.fail('must not send') });
  assert.equal(result.status, 'not-configured');
});

test('notification shows numeric statistics in plain Chinese without Markdown headers', async t => {
  const f = fixture(t), calls = [];
  fs.writeFileSync(path.join(f.dir, 'report.md'), '# 测试结果\n\n任务：渠道看板\n\n**本次结果：失败；执行状态：执行已结束。**\n\n| 原文件用例 | 本次计划 | 结构检查可执行 | 已结束 | 执行中 | 未执行 |\n|---:|---:|---:|---:|---:|---:|\n| 138 | 36 | 36 | 36 | 0 | 0 |\n\n| 通过 | 失败 | 执行错误 | 缺数据 | 阻塞 | 跳过 |\n|---:|---:|---:|---:|---:|---:|\n| 18 | 18 | 0 | 0 | 0 | 0 |\n');
  await notifyDingTalkReport(f.run, { env: f.env, runDws: async argv => { calls.push(argv); return { openMessageId: 'message', openConversationId: 'conversation' }; } });
  const message = calls[0][calls[0].indexOf('--text') + 1];
  assert.match(message, /本次运行：36 条/);
  assert.match(message, /通过 18 条/);
  assert.match(message, /失败 18 条/);
  assert.match(message, /渠道看板/);
  assert.doesNotMatch(message, /\*\*|\||completed|^##/m);
});

test('HTML report renders real headings and complete tables instead of Markdown source', t => {
  const f = fixture(t);
  fs.writeFileSync(path.join(f.dir, 'report.md'), '# 测试结果\n\n**本次结果：失败**\n\n| 通过 | 失败 |\n|---:|---:|\n| 18 | 18 |\n\n## 失败用例\n\n实际：接口错误\n');
  const html = portableReport(path.join(f.dir, 'report.md'));
  assert.match(html, /<h1>测试结果<\/h1>/);
  assert.match(html, /<th>通过<\/th>/);
  assert.match(html, /<td>18<\/td>/);
  assert.match(html, /<strong>本次结果：失败<\/strong>/);
  assert.doesNotMatch(html, /\|---|\*\*本次结果/);
});

test('missing numeric rows never become zero counts or a copied table header', async t => {
  const f = fixture(t), calls = [];
  fs.writeFileSync(path.join(f.dir, 'report.md'), '# 测试结果\n任务：缺少统计行\n| 通过 | 失败 | 执行错误 | 缺数据 | 阻塞 | 跳过 |\n|---:|---:|---:|---:|---:|---:|\n');
  await notifyDingTalkReport(f.run, { env: f.env, runDws: async argv => { calls.push(argv); return { openMessageId: 'message', openConversationId: 'conversation' }; } });
  const message = calls[0][calls[0].indexOf('--text') + 1];
  assert.match(message, /未取得可核对的用例统计/);
  assert.doesNotMatch(message, /通过 0|失败 0|\|/);
});

test('portable report embeds angle-wrapped encoded screenshot links and escapes HTML', t => {
  const f = fixture(t);
  fs.writeFileSync(path.join(f.dir, '截图 one.png'), Buffer.from([1,2,3]));
  fs.writeFileSync(path.join(f.dir, 'report.md'), '<script>alert(1)</script>\n[截图](<%E6%88%AA%E5%9B%BE%20one.png>)\n[证据](<missing.json>)');
  const html = portableReport(path.join(f.dir, 'report.md'));
  assert.match(html, /data:image\/png;base64,AQID/);
  assert.match(html, /本地证据未附/);
  assert.doesNotMatch(html, /<script>/);
});

test('native JSONML preserves merged tables and marks embedded unsupported content for review', () => {
  const doc = normalizeCliResult({ complete: true, content: { jsonml: JSON.stringify(['root', {},
    ['table', {}, ['tr', {}, ['tc', { rowSpan: 2, colSpan: 3 }, ['p', {}, 'A < B']]]],
    ['img', { src: '/core/image.png' }], ['tag', { tagType: 'attachment' }]]) } });
  assert.match(doc.content, /rowspan="2" colspan="3"/);
  assert.match(doc.content, /A &lt; B/);
  assert.match(doc.content, /https:\/\/alidocs.dingtalk.com\/core\/image.png/);
  assert.equal(doc.review_items.length, 1);
});

test('dlink cycles stop and profile ambiguity prevents reading', async () => {
  await assert.rejects(fetchDingTalkDocument('https://alidocs.dingtalk.com/i/nodes/root', { env: {}, runDws: async () => ({ profiles: [{ profile: 'a', isOrgCurrent: true }, { profile: 'b', isOrgCurrent: true }] }) }), /DINGTALK_PROFILE_REQUIRED/);
  await assert.rejects(fetchDingTalkDocument('https://alidocs.dingtalk.com/i/nodes/root', { env: { DINGTALK_CLI_PROFILE: 'a' }, runDws: async argv => argv[0] === 'drive' ? { result: { extension: 'dlink' } } : { result: { linkSourceInfo: { nodeId: 'root' } } } }), /DINGTALK_LINK_CYCLE_OR_LIMIT/);
});
