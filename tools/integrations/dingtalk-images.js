'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID, createHash } = require('node:crypto');
const { runDws } = require('./dws');
const { exportedImages } = require('../docx-image-assets');
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const inside = (root, file) => { const relative = path.relative(root, file); return relative && !relative.startsWith('..') && !path.isAbsolute(relative); };

// One authorized server-side export per document. Credentials remain inside
// DWS; no browser cookies or DWS tokens are copied into HTTP requests.
function documentImageReader(nodeId, rawJsonml, options = {}) {
  let pending;
  async function load(directory) {
    const cwd = fs.realpathSync(options.cwd || process.cwd());
    fs.mkdirSync(directory, { recursive: true });
    const dir = fs.realpathSync(directory);
    if (!inside(cwd, dir)) throw Error('ASSET_EXPORT_OUTPUT_OUTSIDE_WORKSPACE');
    const output = path.join(dir, 'document-images-' + randomUUID() + '.docx');
    let result;
    try { result = await (options.runDws || runDws)(['doc', '+export', '--node', nodeId, '--export-format', 'docx', '--max-polls', '8', '--output', path.relative(cwd, output)], { ...options, cwd }); }
    catch (error) { throw Error(/^DINGTALK_[A-Z_]+$/.test(error.code || '') ? 'ASSET_' + error.code : 'ASSET_AUTHORIZED_EXPORT_FAILED'); }
    if (result.ok !== true || result.status !== 'success' || result.complete === false
      || !result.data?.localPath || !(result.data.sizeBytes > 0)) throw Error('ASSET_AUTHORIZED_EXPORT_FAILED');
    const file = fs.realpathSync(path.resolve(cwd, result.data.localPath));
    if (file !== output || !inside(dir, file)) throw Error('ASSET_EXPORT_INVALID_OUTPUT');
    const stat = fs.statSync(file), limit = options.maxExportBytes || 64 * 1024 * 1024;
    if (!stat.isFile() || stat.size > limit || stat.size !== result.data.sizeBytes) throw Error('ASSET_EXPORT_TOO_LARGE');
    const bytes = fs.readFileSync(file);
    const images = exportedImages(bytes, rawJsonml, { maxPartBytes: options.maxAssetBytes, maxTotalBytes: limit });
    return { images, provenance: { kind: 'dingtalk-authorized-docx-export', node_id: nodeId, export_file: file,
      export_sha256: sha256(bytes), alignment: 'ordered-images-and-preceding-text' } };
  }
  return async (asset, directory) => {
    // Cache failures as well: permission/export failures never trigger one job
    // per image or fall back to unauthenticated resource URLs.
    if (!pending) pending = load(directory);
    const result = await pending;
    const matches = result.images.filter(image => image.url === asset.original_url);
    if (!matches.length || matches.some(image => sha256(image.bytes) !== sha256(matches[0].bytes))) throw Error('ASSET_EXPORT_SOURCE_MISMATCH');
    return { bytes: matches[0].bytes, provenance: { ...result.provenance, image_index: matches[0].index, relationship_id: matches[0].relationship_id } };
  };
}
module.exports = { documentImageReader };
