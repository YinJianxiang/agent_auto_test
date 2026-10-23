'use strict';
const fs = require('node:fs'), path = require('node:path');
const { ROOT, readDocument, sha256File, hashDefinition } = require('./common');
function runtimeVersion(root = ROOT) {
  const file = path.join(root, 'release-manifest.json');
  if (!fs.existsSync(file)) return { mode: 'source', engine_revision: null };
  const manifest = readDocument(file);
  const files = manifest.files.filter(f => /^(tools|core)\//.test(f.file));
  const changed = files.filter(f => !fs.existsSync(path.join(root, f.file)) || sha256File(path.join(root, f.file)) !== f.sha256).map(f => f.file);
  if (changed.length) throw Error(`RELEASE_ENGINE_CHANGED: ${changed.join(',')}`);
  return { mode: 'release', version: manifest.version, created_at: manifest.created_at, engine_revision: hashDefinition(files) };
}
module.exports = { runtimeVersion };
