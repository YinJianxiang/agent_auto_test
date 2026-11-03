'use strict';
// Read only the document XML, relationships and referenced image parts. No
// archive paths are extracted to disk and decompression is explicitly bounded.
const path = require('node:path');
const { inflateRawSync } = require('node:zlib');

function zipParts(bytes, maxPartBytes, maxTotalBytes) {
  const fail = () => { throw Error('ASSET_EXPORT_INVALID_ARCHIVE'); };
  let end = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65557); i--) {
    if (bytes.readUInt32LE(i) === 0x06054b50 && i + 22 + bytes.readUInt16LE(i + 20) === bytes.length) { end = i; break; }
  }
  if (end < 0 || bytes.readUInt16LE(end + 4) || bytes.readUInt16LE(end + 6)) fail();
  const count = bytes.readUInt16LE(end + 10), size = bytes.readUInt32LE(end + 12), offset = bytes.readUInt32LE(end + 16);
  if (count > 4096 || count !== bytes.readUInt16LE(end + 8) || offset + size > end) fail();
  const parts = new Map(); let cursor = offset, total = 0;
  for (let i = 0; i < count; i++) {
    if (cursor + 46 > offset + size || bytes.readUInt32LE(cursor) !== 0x02014b50) fail();
    const flags = bytes.readUInt16LE(cursor + 8), method = bytes.readUInt16LE(cursor + 10);
    const compressed = bytes.readUInt32LE(cursor + 20), expanded = bytes.readUInt32LE(cursor + 24);
    const nameLength = bytes.readUInt16LE(cursor + 28), extra = bytes.readUInt16LE(cursor + 30), comment = bytes.readUInt16LE(cursor + 32);
    const local = bytes.readUInt32LE(cursor + 42), next = cursor + 46 + nameLength + extra + comment;
    if (next > offset + size || flags & 1 || ![0, 8].includes(method) || local >= offset) fail();
    const name = bytes.subarray(cursor + 46, cursor + 46 + nameLength).toString('utf8');
    if (!name || name.includes('\\') || name.includes('\0') || name.startsWith('/') || name.includes(':')
      || name.split('/').includes('..') || parts.has(name)) fail();
    total += expanded;
    if (expanded > maxPartBytes || total > maxTotalBytes) throw Error('ASSET_EXPORT_TOO_LARGE');
    parts.set(name, { flags, method, compressed, expanded, local }); cursor = next;
  }
  if (cursor !== offset + size) fail();
  return name => {
    const p = parts.get(name); if (!p) throw Error('ASSET_EXPORT_PART_MISSING');
    if (p.local + 30 > offset || bytes.readUInt32LE(p.local) !== 0x04034b50) fail();
    const nameLength = bytes.readUInt16LE(p.local + 26), extra = bytes.readUInt16LE(p.local + 28);
    const start = p.local + 30 + nameLength + extra;
    if (start + p.compressed > offset || bytes.readUInt16LE(p.local + 8) !== p.method
      || bytes.subarray(p.local + 30, p.local + 30 + nameLength).toString('utf8') !== name) fail();
    const compressed = bytes.subarray(start, start + p.compressed);
    let result;
    try { result = p.method === 0 ? compressed : inflateRawSync(compressed, { maxOutputLength: maxPartBytes }); }
    catch { throw Error('ASSET_EXPORT_INVALID_ARCHIVE'); }
    if (result.length !== p.expanded) fail();
    return result;
  };
}

const decode = text => text.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (entity, name) => {
  if (name[0] === '#') { const code = name[1].toLowerCase() === 'x' ? parseInt(name.slice(2), 16) : Number(name.slice(1)); return String.fromCodePoint(code); }
  return { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }[name.toLowerCase()];
});
function attrs(tag) {
  return Object.fromEntries([...tag.matchAll(/([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)].map(m => [m[1], decode(m[2] ?? m[3])]));
}
const normalize = text => text.replace(/\s/g, '');

function sourceImages(raw) {
  const tree = typeof raw === 'string' ? JSON.parse(raw) : raw;
  const images = [], chunks = [''];
  function walk(node) {
    if (typeof node === 'string' || typeof node === 'number') { chunks[chunks.length - 1] += String(node); return; }
    if (!Array.isArray(node)) return;
    const a = node[1] && !Array.isArray(node[1]) && typeof node[1] === 'object' ? node[1] : null;
    if (node[0] === 'img') {
      const url = new URL(a?.src, 'https://alidocs.dingtalk.com');
      if (url.protocol !== 'https:') throw Error('ASSET_EXPORT_SOURCE_MISMATCH');
      images.push(url.href); chunks.push(''); return;
    }
    for (const child of node.slice(a ? 2 : 1)) walk(child);
  }
  walk(tree); return { images, chunks };
}

function exportedImages(bytes, raw, options = {}) {
  const part = zipParts(bytes, options.maxPartBytes || 20 * 1024 * 1024, options.maxTotalBytes || 64 * 1024 * 1024);
  const document = part('word/document.xml').toString('utf8');
  const relationships = part('word/_rels/document.xml.rels').toString('utf8');
  if (/<!DOCTYPE|<!ENTITY/i.test(document + relationships)) throw Error('ASSET_EXPORT_INVALID_XML');
  const rels = new Map();
  for (const m of relationships.matchAll(/<(?:\w+:)?Relationship\b[^>]*\/?\s*>/g)) {
    const a = attrs(m[0]); if (!a.Id || rels.has(a.Id)) throw Error('ASSET_EXPORT_INVALID_XML'); rels.set(a.Id, a);
  }
  const chunks = [''], references = [];
  // WordprocessingML text runs and DrawingML embedded image references, in
  // document order. Unsupported shapes/linked images fail closed by alignment.
  for (const m of document.matchAll(/<w:t\b[^>]*>([\s\S]*?)<\/w:t>|<a:blip\b[^>]*\/?\s*>/g)) {
    if (m[1] !== undefined) chunks[chunks.length - 1] += decode(m[1]);
    else {
      const a = attrs(m[0]); if (!a['r:embed'] || a['r:link']) throw Error('ASSET_EXPORT_SOURCE_MISMATCH');
      references.push(a['r:embed']); chunks.push('');
    }
  }
  const source = sourceImages(raw);
  if (!source.images.length || references.length !== source.images.length
    || source.images.some((_, index) => normalize(source.chunks[index]) !== normalize(chunks[index]))) throw Error('ASSET_EXPORT_SOURCE_MISMATCH');
  return source.images.map((url, index) => {
    const relationship = rels.get(references[index]);
    if (!relationship || !relationship.Type?.endsWith('/image') || relationship.TargetMode === 'External') throw Error('ASSET_EXPORT_SOURCE_MISMATCH');
    const target = relationship.Target;
    if (!target || /[\\:\0]/.test(target) || target.startsWith('/') || target.split('/').includes('..')) throw Error('ASSET_EXPORT_INVALID_IMAGE_PATH');
    const name = path.posix.normalize('word/' + target);
    if (!name.startsWith('word/media/')) throw Error('ASSET_EXPORT_INVALID_IMAGE_PATH');
    return { url, bytes: part(name), index, relationship_id: references[index] };
  });
}

module.exports = { exportedImages, sourceImages };
