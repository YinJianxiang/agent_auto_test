'use strict';

const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { isUtf8 } = require('node:buffer');
const { rewrite } = require('./output-links');
const { digest, join } = require('./output-snapshot');

// Only the fixed call is compiled. Report content is data, never script source.
const parse = new vm.Script('rewrite(text, oldFile, newFile, lookup)');
const maxBytes = 32 * 1024 * 1024;

function build(tree, map, sourceRoot, stagePath, registry) {
  const changes = [], missing = [];
  const root = fs.realpathSync.native(sourceRoot);
  const folded = process.platform === 'win32'
    ? new Map(Array.from(map, ([name, value]) => [name.toLowerCase(), value])) : null;
  let current;
  function lookup(target) {
    const key = path.relative(sourceRoot, target).split(path.sep).join('/');
    const found=map.get(key) ?? folded?.get(key.toLowerCase());
    if(found)return found;
    if(/\/[a-f0-9]{64}\.\w+$/i.test(key)){
      const asset=map.get(key.replace('/document.json.review/document.json.assets/','/document.json.assets/'));
      if(asset)return asset;
    }
    // Old reports were copied from the workbench or nested under a regression folder.
    const evidence=key.match(/(?:^|\/)evidence\/(RUN-[\w-]+)\/(.+)$/);
    if(evidence){
      const store=require('./output-store');
      const run=(registry||store.registry()).runs[evidence[1]];
      if(run){
        const folder=path.relative(sourceRoot,path.dirname(path.resolve(store.ROOT,run))).split(path.sep).join('/');
        const file=map.get(folder+'/evidence/'+evidence[2]);if(file)return file;
      }
    }
    const area=key.match(/^.*\/(0[1-5]-(?:requirement|analysis|cases|runs|report)\/.*)$/);
    if(area && key.split('/')[0]===current.split('/')[0])return map.get(current.split('/')[0]+'/'+area[1]);
  }
  const context = vm.createContext({ rewrite, lookup });
  for (const { path: name } of tree.files) {
    current=name;
    if (!/\.(?:html?|md|markdown)$/i.test(name)) continue;
    const oldFile = join(sourceRoot, name), newFile = map.get(name);
    if (!newFile || !path.isAbsolute(newFile)) throw Error('INVALID_RELINK_TARGET: ' + name);
    const copy = stagePath(newFile);
    const stat = fs.lstatSync(copy);
    const rel = path.relative(root, fs.realpathSync.native(copy));
    if (!stat.isFile() || stat.nlink !== 1 ||
        !(path.isAbsolute(rel) || rel.startsWith('..' + path.sep))) {
      throw Error('UNSAFE_RELINK_COPY: ' + name);
    }
    if (stat.size > maxBytes) {
      missing.push({ path: name, reason: 'too-large' });
      continue;
    }
    const bytes = fs.readFileSync(copy);
    if (!isUtf8(bytes) || bytes.includes(0)) {
      missing.push({ path: name, reason: 'not-utf8-text' });
      continue;
    }
    const text = bytes.toString('utf8');
    if (!/href|src/i.test(text) && !text.includes('](') && !text.includes(']:')) continue;
    let result;
    try {
      // Malformed Markdown can trigger quadratic backtracking even below the size cap.
      Object.assign(context, { text, oldFile, newFile });
      result = parse.runInContext(context, { timeout: 1500 });
    } catch (error) {
      if (error.code !== 'ERR_SCRIPT_EXECUTION_TIMEOUT') throw error;
      missing.push({ path: name, reason: 'rewrite-timeout' });
      continue;
    } finally {
      context.text = null;
    }
    for (const link of result.missing) missing.push({ path: name, link });
    if (!result.changed) continue;
    fs.writeFileSync(copy, result.text);
    changes.push({ path: name, sha256: digest(result.text), changed: result.changed });
  }
  return { changes, missing };
}

module.exports = { build };
