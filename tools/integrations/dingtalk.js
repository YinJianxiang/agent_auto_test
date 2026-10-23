'use strict';

const { loadEnvFile } = require('./tapd');

function parseDingTalkUrl(value) {
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || !['alidocs.dingtalk.com', 'docs.dingtalk.com'].includes(url.hostname)) return null;
    return url.pathname.match(/^\/i\/nodes\/([A-Za-z0-9_-]+)\/?$/)?.[1] || null;
  } catch { return null; }
}

function extractDingTalkUrls(text) {
  const found = new Map();
  for (const match of String(text).matchAll(/https:\/\/(?:alidocs|docs)\.dingtalk\.com\/i\/nodes\/[A-Za-z0-9_-]+/g)) {
    found.set(parseDingTalkUrl(match[0]), match[0]);
  }
  return [...found.values()];
}

// Remote errors can contain the MCP URL's authentication query. Only publish
// locally defined error codes; never persist transport exception messages.
class DingTalkFetchError extends Error {
  constructor(code) { super(code); this.name = 'DingTalkFetchError'; this.code = code; }
}

function classifyDingTalkError(error) {
  const status = Number(error?.status || error?.statusCode || error?.code);
  const text = String(error?.message || error || '');
  if (status === 401 || /\b(?:HTTP|status|code)\W*401\b|unauthorized|invalid.{0,12}token|authentication|未登录|认证失败/i.test(text)) return 'DINGTALK_AUTH_FAILED';
  if (status === 403 || /\b(?:HTTP|status|code)\W*403\b|forbidden|permission.denied|access.denied|无权限|权限不足/i.test(text)) return 'DINGTALK_PERMISSION_DENIED';
  if (status === 404 || /\b(?:HTTP|status|code)\W*404\b|document.not.found|文档不存在/i.test(text)) return 'DINGTALK_DOCUMENT_NOT_FOUND';
  if (status === 429 || /\b(?:HTTP|status|code)\W*429\b|rate.limit|too.many.requests/i.test(text)) return 'DINGTALK_RATE_LIMITED';
  if (/timeout|timed.out|abort/i.test(text)) return 'DINGTALK_TIMEOUT';
  return 'DINGTALK_MCP_CONNECTION_OR_CALL_FAILED';
}

function documentBody(payload) {
  if (!payload || typeof payload !== 'object' || payload.isError === true || payload.success === false || payload.ok === false) {
    const code = classifyDingTalkError({ status: payload?.status || payload?.code, message: payload?.message || payload?.error });
    throw new DingTalkFetchError(code === 'DINGTALK_MCP_CONNECTION_OR_CALL_FAILED' ? 'DINGTALK_REMOTE_ERROR' : code);
  }
  const candidates = [payload, payload.data, payload.result];
  for (const obj of candidates) {
    if (!obj || typeof obj !== 'object') continue;
    const body = obj.markdown || obj.content;
    if (typeof body === 'string' && body.trim()) return {
      title: String(obj.title || payload.title || ''), content: body.trim(),
      truncated: [obj, obj.meta, payload, payload.meta].some(m => m && (m.truncated === true || m.hasMore === true || m.has_more === true || m.nextCursor || m.next_cursor)),
      pagination: { has_more: Boolean(obj.hasMore || obj.has_more || payload.hasMore || payload.has_more), next_cursor_present: Boolean(obj.nextCursor || obj.next_cursor || payload.nextCursor || payload.next_cursor) },
      version: obj.version || obj.revision || payload.version || null,
    };
  }
  throw new DingTalkFetchError('DINGTALK_EMPTY_OR_UNSUPPORTED_DOCUMENT');
}

function normalizeMcpResult(result) {
  if (result.isError) {
    const code = classifyDingTalkError({ message: (result.content || []).map(c => c.text || '').join('\n') });
    throw new DingTalkFetchError(code === 'DINGTALK_MCP_CONNECTION_OR_CALL_FAILED' ? 'DINGTALK_REMOTE_ERROR' : code);
  }
  if (result.structuredContent) {
    const body = documentBody(result.structuredContent);
    if (result._meta?.truncated || result._meta?.hasMore) body.truncated = true;
    return body;
  }
  const text = (result.content || []).filter(c => c.type === 'text').map(c => c.text).join('\n').trim();
  if (!text) throw new DingTalkFetchError('DINGTALK_EMPTY_OR_UNSUPPORTED_DOCUMENT');
  let parsed;
  try { parsed = JSON.parse(text); } catch { throw new DingTalkFetchError('DINGTALK_UNSTRUCTURED_RESPONSE'); }
  const body = documentBody(parsed);
  if (result._meta?.truncated || result._meta?.hasMore) body.truncated = true;
  return body;
}

async function fetchDingTalkDocument(url, options = {}) {
  loadEnvFile();
  const nodeId = parseDingTalkUrl(url);
  if (!nodeId) throw new DingTalkFetchError('DINGTALK_UNSUPPORTED_URL');
  const env = options.env || process.env;
  const seconds = Number(env.REQUIREMENT_FETCH_TIMEOUT_SEC || 30);
  const timeout = Math.max(5, Number.isFinite(seconds) ? seconds : 30) * 1000;
  let body, source;
  if (env.DINGTALK_MCP_URL) {
    const { Client } = require('@modelcontextprotocol/sdk/client/index.js');
    const { StreamableHTTPClientTransport } = require('@modelcontextprotocol/sdk/client/streamableHttp.js');
    const client = new Client({ name: 'agent-auto-test-requirements', version: '1.0.0' });
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeout);
    try {
      let endpoint;
      try { endpoint = new URL(env.DINGTALK_MCP_URL); } catch { throw new DingTalkFetchError('DINGTALK_INVALID_CONFIGURATION'); }
      if (!['https:', 'http:'].includes(endpoint.protocol)) throw new DingTalkFetchError('DINGTALK_INVALID_CONFIGURATION');
      const transport = new StreamableHTTPClientTransport(endpoint, {
        fetch: (input, init) => fetch(input, { ...init, signal: AbortSignal.any([controller.signal, ...(init?.signal ? [init.signal] : [])]) }),
      });
      await client.connect(transport);
      body = normalizeMcpResult(await client.callTool({ name: 'get_document_content', arguments: { nodeId, format: 'markdown' } }, undefined, { timeout }));
      source = 'dingtalk_mcp';
    } catch (error) {
      throw error instanceof DingTalkFetchError ? error : new DingTalkFetchError(classifyDingTalkError(error));
    } finally { clearTimeout(timer); await client.close().catch(() => {}); }
  } else if (env.DINGTALK_DOC_BRIDGE_URL) {
    try {
      const response = await fetch(env.DINGTALK_DOC_BRIDGE_URL, {
        method: 'POST', headers: { 'Content-Type': 'application/json', ...(env.DINGTALK_DOC_BRIDGE_TOKEN ? { Authorization: `Bearer ${env.DINGTALK_DOC_BRIDGE_TOKEN}` } : {}) },
        body: JSON.stringify({ nodeId, format: 'markdown' }), signal: AbortSignal.timeout(timeout),
      });
      if (!response.ok) throw new DingTalkFetchError(`DINGTALK_BRIDGE_HTTP_${response.status}`);
      body = documentBody(await response.json()); source = 'dingtalk_bridge';
    } catch (error) { throw error instanceof DingTalkFetchError ? error : new DingTalkFetchError('DINGTALK_BRIDGE_CONNECTION_FAILED'); }
  } else { throw new DingTalkFetchError('DINGTALK_NOT_CONFIGURED'); }
  return { ...body, title: body.title || nodeId, node_id: nodeId, url, source };
}

module.exports = { parseDingTalkUrl, extractDingTalkUrls, fetchDingTalkDocument, normalizeMcpResult, DingTalkFetchError, classifyDingTalkError };
