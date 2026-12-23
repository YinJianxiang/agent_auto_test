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

class DingTalkFetchError extends Error {
  constructor(code) { super(code); this.name = 'DingTalkFetchError'; this.code = code; }
}
const { runDws, selectProfile, errorCode } = require('./dws');
const classifyDingTalkError = error => /timeout|timed.out|abort/i.test(String(error?.message)) ? 'DINGTALK_TIMEOUT' : errorCode(error);

function jsonmlContent(value) {
  let tree;
  try { tree = typeof value === 'string' ? JSON.parse(value) : value; }
  catch { throw new DingTalkFetchError('DINGTALK_UNSTRUCTURED_RESPONSE'); }
  const unsupported = new Set();
  const embeddedReferences = [];
  const esc = value => String(value ?? '').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
  const url = value => { try { const u = new URL(value, 'https://alidocs.dingtalk.com'); return u.protocol === 'https:' ? u.href : ''; } catch { return ''; } };
  let hasStrikethrough = false;
  function render(node, inTable = false, inheritedStrike = false) {
    if (typeof node === 'string' || typeof node === 'number') {
      // Escape text inside HTML deletion markers as well as table cells.
      const text = inTable || inheritedStrike ? esc(node) : String(node);
      if (inheritedStrike && text) {
        hasStrikethrough = true;
        return `<del>${text}</del>`;
      }
      return text;
    }
    if (!Array.isArray(node) || typeof node[0] !== 'string') { unsupported.add('invalid-node'); return ''; }
    const [tag] = node;
    const attrs = node[1] && !Array.isArray(node[1]) && typeof node[1] === 'object' ? node[1] : {};
    const children = node.slice(attrs === node[1] ? 2 : 1);
    const strike = ['s', 'del', 'strike'].includes(tag) ||
      (typeof attrs.strike === 'boolean' ? attrs.strike : inheritedStrike);
    const body = children.map(n => render(n, inTable || tag === 'table', strike)).join('');
    if (tag === 'root') return body;
    if (/^h[1-6]$/.test(tag)) return inTable ? `<${tag}>${body}</${tag}>` : `\n${'#'.repeat(Number(tag[1]))} ${body}\n`;
    if (tag === 'p') return inTable ? `<p>${body}</p>` : `\n${attrs.list ? (attrs.list.isOrdered ? '1. ' : '- ') : ''}${body}\n`;
    if (['span','strong','b','em','i','u','s','del','strike'].includes(tag)) return body;
    if (tag === 'br') return inTable ? '<br>' : '\n';
    if (tag === 'a') return `<a href="${esc(url(attrs.href))}">${body}</a>`;
    if (tag === 'img') return `<img src="${esc(url(attrs.src))}" alt="${esc(attrs.name || 'image')}">`;
    if (['table','tr','tbody','thead'].includes(tag)) return `\n<${tag}>${body}</${tag}>\n`;
    if (['tc','td','th'].includes(tag)) return `<td rowspan="${Number(attrs.rowSpan) || 1}" colspan="${Number(attrs.colSpan) || 1}">${body}</td>`;
    if (['code','pre','blockquote','ul','ol','li'].includes(tag)) return `<${tag}>${body}</${tag}>`;
    if (['tag', 'card'].includes(tag) && attrs.metadata?.type === 'application/x-alidocs-plugin-attachment') {
      const stableId = value => typeof value === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(value) ? value : undefined;
      const reference = { kind: 'embedded-reference', node_type: tag, block_id: stableId(attrs.uuid),
        resource_id: stableId(attrs.metadata.id), status: 'pending',
        reason: '嵌入引用未返回文档地址。请在原文对应位置打开引用，获取正文和原型后再审阅。' };
      const target = [attrs.href, attrs.url, attrs.metadata.href, attrs.metadata.url].map(parseDingTalkUrl).find(Boolean);
      if (target) reference.target_url = `https://alidocs.dingtalk.com/i/nodes/${target}`;
      embeddedReferences.push(reference);
      return `\n[待审阅嵌入引用：${reference.block_id || reference.resource_id || tag}]${body}\n`;
    }
    unsupported.add(tag);
    return `\n[待审阅 JSONML 节点：${esc(tag)}]${body}\n`;
  }
  const content = render(tree).trim();
  return { content, unsupported: [...unsupported], hasStrikethrough, embeddedReferences };
}

function normalizeCliResult(payload) {
  if (!payload || payload.error || payload.success === false || payload.ok === false || ['failed','error'].includes(payload.status)) throw new DingTalkFetchError(classifyDingTalkError(payload));
  const candidates = [payload, payload.content, payload.result, payload.data].filter(p => p && typeof p === 'object');
  const obj = candidates.find(p => typeof p.jsonml === 'string' || Array.isArray(p.jsonml) || typeof p.markdown === 'string' || typeof p.content === 'string');
  if (!obj || candidates.some(p => p._mock === true)) throw new DingTalkFetchError('DINGTALK_EMPTY_OR_UNSUPPORTED_DOCUMENT');
  const converted = obj.jsonml ? jsonmlContent(obj.jsonml) : { content: obj.markdown || obj.content, unsupported: [] };
  if (!converted.content?.trim()) throw new DingTalkFetchError('DINGTALK_EMPTY_OR_UNSUPPORTED_DOCUMENT');
  const signals = candidates.flatMap(p => [p, p.meta, p.pagination, p._meta]).filter(Boolean);
  const incomplete = signals.some(p => p.truncated === true || p.complete === false || p.partial === true || p.hasMore || p.has_more || p.nextCursor || p.next_cursor || p.nextPageToken || p.failures?.length);
  return { title: String(obj.title || payload.title || ''), content: converted.content.trim(), truncated: Boolean(incomplete),
    pagination: { has_more: Boolean(signals.some(p => p.hasMore || p.has_more)), next_cursor_present: Boolean(signals.some(p => p.nextCursor || p.next_cursor || p.nextPageToken)) },
    version: obj.revision ?? obj.version ?? null,
    review_items: [
      ...(converted.embeddedReferences || []),
      ...converted.unsupported.map(tag => ({ kind: 'unsupported-jsonml', status: 'pending', reason: `JSONML ${tag} 节点需结合原始结构人工审阅。` })),
      ...(converted.hasStrikethrough ? [{ kind: 'strikethrough', status: 'pending', reason: '原文含删除线，已用 <del> 保留；请结合上下文审阅其有效性，不将划删除线的文字直接当作有效验收要求，也不自动删除原文。' }] : []),
    ],
    raw_jsonml: obj.jsonml || null };
}

async function fetchDingTalkDocument(url, options = {}) {
  loadEnvFile();
  const entry = parseDingTalkUrl(url);
  if (!entry) throw new DingTalkFetchError('DINGTALK_UNSUPPORTED_URL');
  const call = options.runDws || runDws;
  const profile = await selectProfile(options);
  const scoped = { ...options, profile };
  let nodeId = entry;
  const visited = new Set();
  for (;;) {
    if (visited.has(nodeId) || visited.size >= 10) throw new DingTalkFetchError('DINGTALK_LINK_CYCLE_OR_LIMIT');
    visited.add(nodeId);
    const info = await call(['drive', 'info', '--node', nodeId], scoped);
    const item = info.result;
    if (!item || item.success === false) throw new DingTalkFetchError('DINGTALK_UNSUPPORTED_NODE');
    if (item.extension === 'adoc') break;
    if (item.extension !== 'dlink') throw new DingTalkFetchError('DINGTALK_UNSUPPORTED_NODE');
    const detail = await call(['doc', 'info', '--node', item.fileId || item.nodeId || nodeId], scoped);
    const target = detail.result?.linkSourceInfo || detail.linkSourceInfo;
    if (!target?.nodeId) throw new DingTalkFetchError('DINGTALK_UNRESOLVED_LINK');
    nodeId = target.nodeId;
  }
  const body = normalizeCliResult(await call(['doc', '+fetch', '--node', nodeId, '--scope', 'full', '--detail', 'full'], scoped));
  return { ...body, title: body.title || nodeId, node_id: nodeId, url, source: 'dingtalk_cli',
    ...(body.raw_jsonml ? { read_image: require('./dingtalk-images').documentImageReader(nodeId, body.raw_jsonml, scoped) } : {}) };
}
module.exports = { parseDingTalkUrl, extractDingTalkUrls, fetchDingTalkDocument, normalizeCliResult, jsonmlContent, DingTalkFetchError, classifyDingTalkError };
