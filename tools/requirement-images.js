'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { fetchImageDownloadUrl, loadEnvFile } = require('./integrations/tapd');

function imageType(bytes) {
  if (bytes.length >= 24 && bytes.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10]))) return 'png';
  if (bytes.length >= 4 && bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255) return 'jpg';
  if (bytes.length >= 10 && /^GIF8[79]a$/.test(bytes.subarray(0, 6).toString())) return 'gif';
  if (bytes.length >= 26 && bytes.subarray(0, 2).toString() === 'BM') return 'bmp';
  return null;
}

async function fetchTapdImages(content, workspaceId, outputDir, options = {}) {
  outputDir = require('./output-store').resolve(outputDir);
  fs.mkdirSync(outputDir, { recursive: true });
  const urls = [...new Set([...content.matchAll(/!\[[^\]]*\]\((https:\/\/[^\s)]+)(?:\s+[^)]*)?\)/g)].map(match => match[1]))];
  const manifest = { workspace_id: String(workspaceId), fetched_at: new Date().toISOString(), images: [] };
  for (const [index, original] of urls.entries()) {
    const item = { id: `image-${index + 1}`, source_url: original, status: 'failed' };
    manifest.images.push(item);
    try {
      const parsed = new URL(original);
      if (!/(^|\.)tapd\.cn$/.test(parsed.hostname)) throw new Error('UNSUPPORTED_IMAGE_HOST');
      const downloadUrl = await (options.resolveImage || fetchImageDownloadUrl)(workspaceId, original);
      const response = await (options.fetchImpl || fetch)(downloadUrl, { signal: AbortSignal.timeout(30000) });
      if (!response.ok) throw new Error(`IMAGE_HTTP_${response.status}`);
      const bytes = Buffer.from(await response.arrayBuffer());
      const type = imageType(bytes);
      if (!type) throw new Error(`INVALID_IMAGE_CONTENT: ${bytes.length} bytes`);
      const filename = `${item.id}.${type}`;
      fs.writeFileSync(path.join(outputDir, filename), bytes);
      Object.assign(item, { status: 'fetched', file: filename, bytes: bytes.length, content_type: response.headers.get('content-type') });
    } catch (error) {
      // Do not persist signed URLs or response bodies containing credentials.
      item.error = /^(IMAGE_HTTP_|INVALID_IMAGE_CONTENT|UNSUPPORTED_IMAGE_HOST)/.test(error.message) ? error.message : 'IMAGE_FETCH_FAILED';
    }
  }
  fs.writeFileSync(path.join(outputDir, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
  return manifest;
}

if (require.main === module) {
  const args = {};
  for (let i = 2; i < process.argv.length; i += 2) args[process.argv[i].replace(/^--/, '')] = process.argv[i + 1];
  if (!args.document || !args['workspace-id'] || !args['output-dir']) throw new Error('Use --document <harness.json|md> --workspace-id <id> --output-dir <dir> [--env-file <file>]');
  loadEnvFile(args['env-file'] || path.resolve('.env'));
  const raw = require('./common').readText(args.document);
  const content = args.document.endsWith('.json') ? JSON.parse(raw).requirement_documents.map(document => document.content || '').join('\n') : raw;
  fetchTapdImages(content, args['workspace-id'], args['output-dir']).then(result => {
    console.log(JSON.stringify(result, null, 2));
    if (result.images.some(image => image.status !== 'fetched')) process.exitCode = 1;
  }).catch(() => { console.error('IMAGE_FETCH_FAILED'); process.exitCode = 1; });
}
module.exports = { fetchTapdImages, imageType };
