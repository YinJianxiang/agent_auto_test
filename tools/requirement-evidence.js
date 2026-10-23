'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { imageType } = require('./requirement-images');
const { parseDingTalkUrl } = require('./integrations/dingtalk');

const sha256 = value => crypto.createHash('sha256').update(value).digest('hex');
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
      const kind = /^\s*#{1,6}\s/.test(line) ? 'heading' : /^\s*\|/.test(line) ? 'table-row' : 'text';
      fragments.push({ kind, line_start: i + 1, line_end: i + 1, text: line });
    }
    const matches = [...line.matchAll(/(!?)\[([^\]]*)\]\(([^\s)]+)(?:\s+"[^"]*")?\)/g)];
    for (const m of matches) links.push({ url: m[3].replace(/&amp;/g, '&'), label: m[2], kind: m[1] ? 'image' : 'link', line: i + 1 });
    for (const m of line.matchAll(/<img\b[^>]*\bsrc=["']([^"']+)["'][^>]*>/gi)) links.push({ url: m[1].replace(/&amp;/g, '&'), label: 'image', kind: 'image', line: i + 1 });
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
  fs.mkdirSync(directory, { recursive: true });
  try {
    let url = allowedAssetUrl(asset.original_url, options.assetHosts);
    if (options.workspaceId && /(^|\.)tapd\.cn$/.test(url.hostname) && asset.kind === 'image') {
      const resolve = options.resolveImage || require('./integrations/tapd').fetchImageDownloadUrl;
      url = allowedAssetUrl(await resolve(options.workspaceId, asset.original_url), options.assetHosts);
    }
    let response;
    for (let redirects = 0; redirects < 4; redirects++) {
      response = await (options.fetchAsset || fetch)(url.href, { redirect: 'manual', signal: AbortSignal.timeout(30000) });
      if ([301, 302, 303, 307, 308].includes(response.status)) {
        await response.body?.cancel();
        url = allowedAssetUrl(new URL(response.headers.get('location'), url).href, options.assetHosts);
      } else break;
    }
    if (!response.ok) throw Error(`ASSET_HTTP_${response.status}`);
    const maxBytes = options.maxAssetBytes || 20 * 1024 * 1024;
    if (Number(response.headers.get('content-length')) > maxBytes) { await response.body?.cancel(); throw Error('ASSET_TOO_LARGE'); }
    const reader = response.body.getReader(), chunks = []; let size = 0;
    try {
      while (true) { const { value, done } = await reader.read(); if (done) break; size += value.length; if (size > maxBytes) throw Error('ASSET_TOO_LARGE'); chunks.push(Buffer.from(value)); }
    } finally { await reader.cancel(); }
    const bytes = Buffer.concat(chunks); if (!bytes.length) throw Error('ASSET_EMPTY');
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
    return { ...asset, status: 'downloaded', file, sha256: digest, bytes: bytes.length, media_type: type, review_status: 'pending' };
  } catch (error) {
    return { ...asset, status: 'failed', error: /^ASSET_[A-Z0-9_]+$/.test(error.message) ? error.message : 'ASSET_DOWNLOAD_FAILED' };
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
