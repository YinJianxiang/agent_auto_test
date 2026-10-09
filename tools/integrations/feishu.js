'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { ROOT } = require('../common');

class FeishuError extends Error { constructor(message, options = {}) { super(message); this.name = 'FeishuError'; this.status = options.status; this.cause = options.cause; } }

function loadEnvFile(file = path.join(ROOT, '.env')) {
  if (!fs.existsSync(file)) return;
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const match = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/);
    if (!match || match[1] in process.env) continue;
    process.env[match[1]] = match[2].replace(/^['"]|['"]$/g, '');
  }
}

async function postJson(url, body, token) {
  const response = await fetch(url, {
    method: 'POST', headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(body),
  });
  const text = await response.text();
  let value;
  try { value = JSON.parse(text); } catch (error) { throw new FeishuError(`Feishu returned invalid JSON: ${text.slice(0, 300)}`, { status: response.status, cause: error }); }
  if (!response.ok || value.code !== 0) throw new FeishuError(`Feishu API error ${response.status}: ${value.msg || text.slice(0, 300)}`, { status: response.status });
  return value;
}

async function tenantAccessToken(appId, appSecret) {
  const base = String(process.env.FEISHU_API_BASE_URL || 'https://open.feishu.cn').replace(/\/$/, '');
  const value = await postJson(`${base}/open-apis/auth/v3/tenant_access_token/internal`, { app_id: appId, app_secret: appSecret });
  if (!value.tenant_access_token) throw new FeishuError('Feishu token response is missing tenant_access_token');
  return value.tenant_access_token;
}

async function sendMessage({ receiveId, receiveIdType, msgType = 'text', content }) {
  loadEnvFile();
  const appId = String(process.env.FEISHU_APP_ID || '').trim();
  const appSecret = String(process.env.FEISHU_APP_SECRET || '').trim();
  if (!appId || !appSecret) throw new FeishuError('Missing FEISHU_APP_ID or FEISHU_APP_SECRET');
  if (!receiveId || !receiveIdType) throw new FeishuError('Feishu receiveId and receiveIdType are required');
  const token = await tenantAccessToken(appId, appSecret);
  const base = String(process.env.FEISHU_API_BASE_URL || 'https://open.feishu.cn').replace(/\/$/, '');
  const url = new URL(`${base}/open-apis/im/v1/messages`);
  url.searchParams.set('receive_id_type', receiveIdType);
  const value = await postJson(url, { receive_id: receiveId, msg_type: msgType, content: JSON.stringify(content) }, token);
  const messageId = value.data?.message_id;
  if (!messageId) throw new FeishuError('Feishu send response is missing data.message_id');
  return messageId;
}

function formatAnalysisMessage({ analysis, source, taskId, runResult }) {
  const result = analysis?.result || analysis || {};
  const lines = [
    taskId ? `自动化测试任务：${taskId}` : '自动化测试需求分析',
    source?.title ? `需求：${source.title}` : '',
    result.summary ? `结论：${result.summary}` : '',
  ].filter(Boolean);
  for (const [label, key] of [['风险', 'risks'], ['测试范围', 'test_scope'], ['不确定项', 'uncertainties']]) {
    const items = Array.isArray(result[key]) ? result[key] : [];
    if (items.length) lines.push(`${label}：${items.join('；')}`);
  }
  if (runResult) {
    const results = Array.isArray(runResult.results) ? runResult.results : [];
    lines.push(`执行结果：${results.map((item) => `${item.case_id}=${item.outcome}`).join('，') || '无结果'}`);
  }
  lines.push('来源：TAPD/Playwright 自动化测试框架');
  return lines.join('\n');
}

async function sendAnalysis({ analysis, source, taskId, runResult, receiveId, receiveIdType }) {
  loadEnvFile();
  return sendMessage({
    receiveId: receiveId || process.env.FEISHU_RECEIVE_ID,
    receiveIdType: receiveIdType || process.env.FEISHU_RECEIVE_ID_TYPE || 'open_id',
    msgType: 'text',
    content: { text: formatAnalysisMessage({ analysis, source, taskId, runResult }) },
  });
}

module.exports = { FeishuError, tenantAccessToken, sendMessage, formatAnalysisMessage, sendAnalysis };
