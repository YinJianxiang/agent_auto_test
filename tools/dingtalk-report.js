'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { ROOT, readDocument, writeDocument, artifactPath } = require('./common');
const { runDws, selectProfile } = require('./integrations/dws');
const { loadEnvFile } = require('./integrations/tapd');
const { notificationSummary, renderReportMarkdown } = require('./report-presentation');
const digest = value => crypto.createHash('sha256').update(value).digest('hex');
const escape = value => String(value).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');

// Export a portable attachment. Local evidence links become embedded images or
// an explicit unavailable notice; recipients never receive broken local URLs.
function portableReport(reportFile) {
  reportFile = require('./output-store').resolve(reportFile);
  const images = [];
  let text = fs.readFileSync(reportFile, 'utf8');
  for (const [key, value] of Object.entries(process.env)) if (value && /PASSWORD|PASSWD|SECRET|TOKEN|COOKIE|AUTHORIZATION|LOGIN_CODE/i.test(key)) text = text.split(value).join('[已隐藏]');
  const markdown = text.replace(/!?\[([^\]]*)\]\(([^)]+)\)/g, (all, label, ref) => {
    ref = ref.replace(/^<|>$/g, '');
    if (/^https:\/\//i.test(ref)) return all;
    let decoded;
    try { decoded = decodeURIComponent(ref); } catch { return `${label}（本地证据未附）`; }
    const file = artifactPath(decoded, path.dirname(reportFile));
    const relative = path.relative(ROOT, file);
    if (relative.startsWith('..') || path.isAbsolute(relative) || !fs.existsSync(file)) return `${label}（本地证据未附）`;
    const real = fs.realpathSync(file), realRelative = path.relative(fs.realpathSync(ROOT), real);
    if (realRelative.startsWith('..') || path.isAbsolute(realRelative)) return `${label}（本地证据未附）`;
    const type = path.extname(real).slice(1).toLowerCase();
    if (!['png','jpg','jpeg','webp','gif'].includes(type)) return `${label}（本地证据未附）`;
    images.push(`<figure><figcaption>${escape(label)}</figcaption><img src="data:image/${type};base64,${fs.readFileSync(real).toString('base64')}"></figure>`);
    return `${label}（见附件内图片 ${images.length}）`;
  });
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>测试报告</title><style>body{font:16px/1.7 "Microsoft YaHei",sans-serif;margin:24px auto;padding:0 20px;max-width:1100px;color:#233044;background:#f8fafc}h1{font-size:28px}h2{font-size:21px;margin-top:36px;border-bottom:2px solid #dbe4f0;padding-bottom:8px}p,td{overflow-wrap:anywhere}table{width:100%;border-collapse:collapse;background:white;margin:16px 0;font-size:14px}th,td{border:1px solid #dbe4f0;padding:10px 12px;text-align:left;vertical-align:top}th{background:#eaf0f8}tbody tr:nth-child(even){background:#f8fafc}.table-scroll{overflow-x:auto}pre{white-space:pre-wrap;overflow-wrap:anywhere;background:#eef2f6;padding:16px}code{font-family:monospace}img{max-width:100%;height:auto}figure{margin:24px 0;padding:12px;background:white;border:1px solid #dbe4f0}figcaption{font-weight:bold;margin-bottom:12px}</style></head><body>${renderReportMarkdown(markdown)}${images.length ? '<h2>截图证据</h2>' : ''}${images.join('\n')}</body></html>`;
}

function receipt(payload) {
  const objects = [];
  const collect = value => {
    if (!value || typeof value !== 'object' || objects.includes(value)) return;
    objects.push(value);
    for (const key of ['result', 'data', 'messageRef', 'sendReceipt']) collect(value[key]);
  };
  collect(payload);
  const get = key => objects.map(p => p[key]).find(v => v !== undefined);
  const failed = objects.some(p => p._mock === true || p.success === false || p.ok === false || p.failures?.length || /fail|error/i.test(String(p.status || p.sendStatus || p.deliveryStatus || '')));
  const openMessageId = get('openMessageId'), openConversationId = get('openConversationId') || get('conversationId');
  return { status: failed ? 'failed' : openMessageId && openConversationId ? 'delivered' : 'unknown',
    openTaskId: get('openTaskId'), openMessageId, openConversationId };
}

async function notifyDingTalkReport(runFile, options = {}) {
  // Test fixtures must never send real messages using a developer's .env.
  if (!options.runDws && (process.env.NODE_TEST_CONTEXT || process.execArgv.includes('--test'))) return { status: 'skipped-test' };
  loadEnvFile();
  const env = options.env || process.env;
  const to = env.DINGTALK_REPORT_TO?.trim(), userId = env.DINGTALK_REPORT_USER_ID?.trim();
  const groupId = env.DINGTALK_REPORT_GROUP_ID?.trim();
  const recipients = [to, userId, groupId].filter(Boolean);
  if (!recipients.length) return { status: 'not-configured', reason: 'DINGTALK_REPORT_RECIPIENT_REQUIRED' };
  if (recipients.length !== 1) return { status: 'blocked', reason: 'DINGTALK_REPORT_RECIPIENT_CONFLICT' };
  const recipient = groupId || userId || to;
  // Keep existing personal delivery keys; namespace groups to avoid receipt collisions.
  const recipientKey = groupId ? { type: 'group', id: groupId } : recipient;
  const deliveryReceipt = payload => {
    const result = receipt(payload);
    if (groupId && result.status === 'delivered' && result.openConversationId !== groupId) {
      return { ...result, status: 'failed', reason: 'DINGTALK_REPORT_CONVERSATION_MISMATCH' };
    }
    return result;
  };
  const call = options.runDws || runDws;
  const run = readDocument(runFile);
  runFile = require('./output-store').resolve(runFile);
  const reportFile = options.reportFile ? require('./output-store').resolve(options.reportFile) : path.join(path.dirname(runFile), 'report.md');
  const directory = path.join(path.dirname(path.resolve(runFile)), 'dingtalk');
  let lock, lockFile, record, state;
  try {
    const profile = await selectProfile({ ...options, env });
    const html = portableReport(reportFile);
    const key = digest(JSON.stringify([profile, recipientKey, html]));
    fs.mkdirSync(directory, { recursive: true });
    record = path.join(directory, `${key}.json`);
    lockFile = record + '.lock';
    try { lock = fs.openSync(lockFile, 'wx'); }
    catch (error) { if (error.code === 'EEXIST') return { status: 'busy', receipt_file: record }; throw error; }
    state = fs.existsSync(record) ? readDocument(record) : { profile, recipient, ...(groupId ? { recipient_type: 'group' } : {}), report_sha256: digest(html), parts: {} };
    const verifiedPart=part=>part?.status==='delivered'&&part.openMessageId&&part.openConversationId&&(!groupId||part.openConversationId===groupId);
    if(state.status==='delivered'&&['summary','report'].every(k=>verifiedPart(state.parts[k]))&&state.parts.summary.openConversationId===state.parts.report.openConversationId)return {...state,receipt_file:record};
    const save = () => { state.updated_at = new Date().toISOString(); writeDocument(record, state); };
    const scoped = { ...options, env, profile, cwd: ROOT };
    const target = groupId ? ['--group', groupId] : userId ? ['--user', userId] : ['--user-query', to];
    const attachment = path.join(directory, `${key}.html`);
    require('./atomic-write').atomicWrite(attachment, html);
    const parts = [
      ['summary', ['--text', notificationSummary(run, fs.readFileSync(reportFile, 'utf8'))]],
      ['report', ['--file', path.relative(ROOT, attachment)]],
    ];
    for (const [name, content] of parts) {
      let part = state.parts[name];
      if (verifiedPart(part)) continue;
      if (part) {
        // A prior write may have committed. Query its task only; never resend.
        if (part.openTaskId) state.parts[name] = { ...part, ...deliveryReceipt(await call(['chat', '+messages-query-send-status', '--open-task-id', part.openTaskId], scoped)), openTaskId: part.openTaskId };
        if (state.parts[name].status !== 'delivered') { state.status = state.parts[name].status; save(); return { ...state, receipt_file: record }; }
        continue;
      }
      state.parts[name] = { status: 'unknown' }; state.status = 'sending'; save();
      part = deliveryReceipt(await call(['chat', '+messages-send', '--as', 'user', ...target, ...content,
        '--idempotency-key', digest(`${key}:${name}`), '--yes'], scoped));
      state.parts[name] = part; save();
      if (part.openTaskId && part.status !== 'failed') {
        part = { ...part, ...deliveryReceipt(await call(['chat', '+messages-query-send-status', '--open-task-id', part.openTaskId], scoped)), openTaskId: part.openTaskId };
        state.parts[name] = part; save();
      }
      if (part.status !== 'delivered') { state.status = part.status; save(); return { ...state, receipt_file: record }; }
    }
    if(state.parts.summary.openConversationId!==state.parts.report.openConversationId){state.status='failed';state.reason='DINGTALK_REPORT_CONVERSATION_MISMATCH';save();return {...state,receipt_file:record};}
    state.status = 'delivered'; save();
    return { ...state, receipt_file: record };
  } catch (error) {
    const reason = /^DINGTALK_[A-Z_]+$/.test(error.code || '') ? error.code : 'DINGTALK_REPORT_FAILED';
    if (state && record) { state.status = 'unknown'; state.reason = reason; writeDocument(record, state); }
    return { status: state ? 'unknown' : 'failed', reason, receipt_file: record };
  } finally {
    if (lock !== undefined) { fs.closeSync(lock); try { fs.unlinkSync(lockFile); } catch { /* Preserve the receipt even if lock cleanup fails. */ } }
  }
}

// Shared by the browser runner and explicit report export. Notification failure
// never changes the saved business test result or triggers another test run.
async function finishRun(runFile, options = {}) {
  const report_file = require('./run-report').writeRunReport(runFile);
  const dingtalk_notification = options.deferNotification===true
    ? {status:'deferred',reason:'WAITING_FOR_WORKFLOW_CLOSEOUT'}
    : await notifyDingTalkReport(runFile, { ...options, reportFile: report_file });
  const current_report = readDocument(path.join(path.dirname(report_file), 'current-report.json'));
  const delivery_file = path.join(path.dirname(report_file), 'last-delivery.json');
  writeDocument(delivery_file, { operation:'run_report_delivery', run_id:readDocument(runFile).run_id,
    run_revision:require('./common').sha256File(runFile), report_file, report_sha256:require('./common').sha256File(report_file),
    dingtalk_notification, recorded_at:new Date().toISOString() });
  return { report_file, current_report, dingtalk_notification, delivery_file };
}

if (require.main === module) {
  const i = process.argv.indexOf('--run');
  if (i < 0 || !process.argv[i + 1]) { console.error('Usage: node tools/dingtalk-report.js --run <run.yaml>'); process.exitCode = 1; }
  else finishRun(path.resolve(process.argv[i + 1])).then(result => {
    console.log(JSON.stringify(result, null, 2));
    if (result.dingtalk_notification.status !== 'delivered') process.exitCode = 1;
  }).catch(() => { console.error('DINGTALK_REPORT_FAILED'); process.exitCode = 1; });
}
module.exports = { notifyDingTalkReport, finishRun, portableReport, receipt };
