'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { imageType } = require('./requirement-images');
const { parseDingTalkUrl } = require('./integrations/dingtalk');

const sha256 = value => crypto.createHash('sha256').update(value).digest('hex');
// Visually verified service error artwork. A valid PNG/HTTP 200 is not proof
// that a protected document image was retrieved. Unknown artwork stays pending.
const permissionPlaceholders = new Set([
  '06834905b43b9aae0acc978c0661e5841b91f523a628474ed7e431e858e82706',
]);
const assetRecovery = code => code === 'ASSET_PERMISSION_PLACEHOLDER'
  ? '服务返回“暂无权限访问”提示图，未取得原图。请结合本资产 transport 核对授权下载方式及资源权限；不能仅重试匿名地址或据此断定正文读取身份无权限。'
  : code.startsWith('ASSET_EXPORT_') || code === 'ASSET_AUTHORIZED_EXPORT_FAILED'
    ? '同一 DWS 身份导出图片失败或导出内容与正文不一致；保留正文和导出证据，核对下载权限及版本后重试。未回退匿名图片地址。'
  : code.startsWith('ASSET_DINGTALK_')
    ? 'DWS 授权导出未完成；检查当前组织登录态、文档下载权限及 CLI 返回状态。正文读取成功不代表导出成功。'
  : /HTTP_401|HTTP_403/.test(code)
    ? '图片服务拒绝访问；请核对图片下载所用身份和资源权限，正文可读不代表图片授权已传递。'
    : '未取得有效资产；保留正文及待审阅项，按错误码检查资源、网络或下载限制。';
const safeUrl = value => { try { const url = new URL(value); url.search = ''; url.hash = ''; return url.href; } catch { return ''; } };
function contentRevisionHash(content) {
  // Expiring image signatures are transport metadata, not requirement changes.
  return sha256(String(content).replace(/https?:\/\/[^\s<>"')]+/g, value => {
    try {
      const url = new URL(value.replace(/&amp;/g, '&'));
      for (const key of [...url.searchParams.keys()]) if (/^(expires|ossaccesskeyid|signature|token|key|x-oss-.+|x-amz-.+)$/i.test(key)) url.searchParams.delete(key);
      return url.href;
    } catch { return value; }
  }));
}

function evidenceInventory(content, docId) {
  const lines = content.split(/\r?\n/), fragments = [], links = [];
  let fenced = false, fenceStart = 0, fenceMarker = '', fenceKind = '';
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i], fence = line.match(/^\s*(`{3,}|~{3,})(.*)$/);
    if (fence && !fenced) { fenced = true; fenceStart = i; fenceMarker = fence[1][0]; fenceKind = fence[2].trim(); continue; }
    if (fenced) {
      if (fence && fence[1][0] === fenceMarker) {
        fragments.push({ kind: /mermaid|plantuml|dot/i.test(fenceKind) ? 'diagram' : 'code', line_start: fenceStart + 1, line_end: i + 1, text: lines.slice(fenceStart, i + 1).join('\n') });
        fenced = false;
      }
      continue;
    }
    if (line.trim()) {
      const kind = /^\s*#{1,6}\s/.test(line) ? 'heading' : /^\s*\||<\/?(?:table|tr|td|th)\b/i.test(line) ? 'table-row' : 'text';
      fragments.push({ kind, line_start: i + 1, line_end: i + 1, text: line });
    }
    const matches = [...line.matchAll(/(!?)\[([^\]]*)\]\(([^\s)]+)(?:\s+"[^"]*")?\)/g)];
    for (const m of matches) links.push({ url: m[3].replace(/&amp;/g, '&'), label: m[2], kind: m[1] ? 'image' : 'link', line: i + 1 });
    for (const m of line.matchAll(/<img\b[^>]*\bsrc=["']([^"']+)["'][^>]*>/gi)) links.push({ url: m[1].replace(/&amp;/g, '&'), label: 'image', kind: 'image', line: i + 1 });
    for (const m of line.matchAll(/<a\b[^>]*\bhref=["']([^"']+)["'][^>]*>/gi)) links.push({ url: m[1].replace(/&amp;/g, '&'), label: 'link', kind: 'link', line: i + 1 });
    for (const m of line.matchAll(/https:\/\/(?:alidocs|docs)\.dingtalk\.com\/i\/nodes\/[A-Za-z0-9_-]+/g)) {
      if (!links.some(l => l.line === i + 1 && l.url.startsWith(m[0]))) links.push({ url: m[0], label: 'linked-document', kind: 'link', line: i + 1 });
    }
  }
  if (fenced) fragments.push({ kind: 'unclosed-code', line_start: fenceStart + 1, line_end: lines.length, text: lines.slice(fenceStart).join('\n') });
  fragments.forEach((f, i) => Object.assign(f, { id: `${docId}:fragment-${i + 1}`, document_id: docId, sha256: sha256(f.text), review_status: 'pending' }));
  const assets = links.filter(l => !parseDingTalkUrl(l.url)).map((l, i) => ({
    id: `${docId}:asset-${i + 1}`, document_id: docId, line: l.line, label: l.label,
    kind: l.kind === 'image' ? 'image' : /\.(pdf|docx?|xlsx?|csv|pptx?|zip)(?:[?#]|$)/i.test(l.url) ? 'attachment' : 'external-link',
    url: safeUrl(l.url), original_url: l.url, status: 'not-fetched', review_status: 'pending',
  }));
  return { fragments, assets };
}

function allowedAssetUrl(value, hosts = []) {
  let url;
  try { url = new URL(value); } catch { throw Error('ASSET_INVALID_URL'); }
  if (url.protocol !== 'https:' || url.username || url.password) throw Error('ASSET_UNSUPPORTED_URL');
  const allowed = ['dingtalk.com', 'alicdn.com', 'aliyuncs.com', 'tapd.cn', ...hosts];
  if (!allowed.some(host => url.hostname === host || url.hostname.endsWith('.' + host))) throw Error('ASSET_HOST_NOT_ALLOWED');
  return url;
}

async function downloadAsset(asset, directory, options = {}) {
  if (asset.kind === 'external-link') return { ...asset, error: 'EXTERNAL_LINK_REQUIRES_REVIEW' };
  if (!directory) return { ...asset, error: 'ASSET_DIRECTORY_NOT_SET' };
  directory = require('./output-store').resolve(directory);
  fs.mkdirSync(directory, { recursive: true });
  const transport = [];
  try {
    const maxBytes = options.maxAssetBytes || 20 * 1024 * 1024;
    let bytes, provenance;
    if (options.readAsset) {
      transport.push({ authentication: 'dws-profile', method: 'doc +export' });
      const result = await options.readAsset(asset, directory);
      if (!Buffer.isBuffer(result?.bytes)) throw Error('ASSET_INVALID_IMAGE');
      bytes = result.bytes; provenance = result.provenance;
      if (bytes.length > maxBytes) throw Error('ASSET_TOO_LARGE');
    } else {
    let url = allowedAssetUrl(asset.original_url, options.assetHosts);
    if (options.workspaceId && /(^|\.)tapd\.cn$/.test(url.hostname) && asset.kind === 'image') {
      const resolve = options.resolveImage || require('./integrations/tapd').fetchImageDownloadUrl;
      url = allowedAssetUrl(await resolve(options.workspaceId, asset.original_url), options.assetHosts);
    }
    let response;
    for (let redirects = 0; redirects < 4; redirects++) {
      response = await (options.fetchAsset || fetch)(url.href, { redirect: 'manual', signal: AbortSignal.timeout(30000) });
      // Deliberately omit paths, signed queries, cookies and authorization.
      transport.push({ host: url.hostname, status: response.status, content_type: response.headers.get('content-type'), authentication: 'anonymous-or-signed-url' });
      if ([301, 302, 303, 307, 308].includes(response.status)) {
        await response.body?.cancel();
        url = allowedAssetUrl(new URL(response.headers.get('location'), url).href, options.assetHosts);
      } else break;
    }
    if (!response.ok) throw Error(`ASSET_HTTP_${response.status}`);
    if (Number(response.headers.get('content-length')) > maxBytes) { await response.body?.cancel(); throw Error('ASSET_TOO_LARGE'); }
    const reader = response.body.getReader(), chunks = []; let size = 0;
    try {
      while (true) { const { value, done } = await reader.read(); if (done) break; size += value.length; if (size > maxBytes) throw Error('ASSET_TOO_LARGE'); chunks.push(Buffer.from(value)); }
    } finally { await reader.cancel(); }
    bytes = Buffer.concat(chunks);
    }
    if (!bytes.length) throw Error('ASSET_EMPTY');
    let type = imageType(bytes);
    if (!type && bytes.subarray(0, 4).toString() === 'RIFF' && bytes.subarray(8, 12).toString() === 'WEBP') type = 'webp';
    if (asset.kind === 'image' && !type) throw Error('ASSET_INVALID_IMAGE');
    if (!type) {
      if (bytes.subarray(0, 5).toString() === '%PDF-') type = 'pdf';
      else if (bytes.subarray(0, 2).toString() === 'PK') type = 'zip';
      else if (/\.(csv)(?:[?#]|$)/i.test(asset.original_url) && !bytes.includes(0)) type = 'csv';
      else throw Error('ASSET_UNSUPPORTED_ATTACHMENT');
    }
    const digest = sha256(bytes), file = path.resolve(directory, digest + '.' + type);
    fs.writeFileSync(file, bytes);
    if (asset.kind === 'image' && permissionPlaceholders.has(digest)) {
      // Keep the response as diagnostics, never as the requested prototype.
      const { file: _oldFile, diagnostic_file: _oldDiagnostic, ...source } = asset;
      const code = 'ASSET_PERMISSION_PLACEHOLDER';
      return { ...source, status: 'failed', error: code, error_detail: { code, message: assetRecovery(code) },
        diagnostic_file: file, sha256: digest, bytes: bytes.length, media_type: type, transport, ...(provenance ? { provenance } : {}), review_status: 'pending' };
    }
    return { ...asset, status: 'downloaded', file, sha256: digest, bytes: bytes.length, media_type: type, transport, ...(provenance ? { provenance } : {}), review_status: 'pending' };
  } catch (error) {
    const code = /^ASSET_[A-Z0-9_]+$/.test(error.message) ? error.message : 'ASSET_DOWNLOAD_FAILED';
    return { ...asset, status: 'failed', error: code, error_detail: { code, message: assetRecovery(code) }, transport, review_status: 'pending' };
  }
}

function compareEvidence(current, previous) {
  const old = new Map((previous.requirement_documents || []).filter(d => d.status !== 'FAILED').map(d => [d.meta?.url, d.meta?.content_revision_hash || contentRevisionHash(d.content || '')]));
  const comparison = [];
  for (const doc of current.requirement_documents) {
    const prior = old.get(doc.meta.url);
    const hash = doc.meta.content_revision_hash;
    comparison.push({ document_id: doc.id, url: doc.meta.url, status: doc.status === 'FAILED' ? 'unavailable' : prior === undefined ? 'new' : prior === hash ? 'unchanged' : 'changed', previous_revision_hash: prior, content_revision_hash: hash });
    old.delete(doc.meta.url);
  }
  for (const [url, hash] of old) comparison.push({ url, status: 'not-observed-this-run', previous_sha256: hash });
  return comparison;
}

module.exports = { sha256, safeUrl, contentRevisionHash, evidenceInventory, downloadAsset, compareEvidence };
