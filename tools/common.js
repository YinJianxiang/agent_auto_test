'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const YAML = require('yaml');
const { atomicWrite: writeAtomically } = require('./atomic-write');
function atomicWrite(file, body) {
  return writeAtomically(require('./output-store').resolve(file), body);
}

const ROOT = path.resolve(__dirname, '..');
const RUNTIME_ROOT = path.join(ROOT, '.test-workbench');
const TASKS_ROOT = path.join(RUNTIME_ROOT, 'tasks');
const RUNS_ROOT = path.join(RUNTIME_ROOT, 'runs');

function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
}

function nowIso() {
  return new Date().toISOString();
}

function readText(file) {
  file = require('./output-store').resolve(file);
  return fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '');
}

function readDocument(file) {
  return parseDocument(file,readText(file));
}

function parseDocument(file, text) {
  const ext = path.extname(file).toLowerCase();
  if (ext === '.json') return JSON.parse(text);
  if (ext === '.yaml' || ext === '.yml') return YAML.parse(text);
  throw new Error(`UNSUPPORTED_DOCUMENT_FORMAT: ${file}`);
}

function writeDocument(file, value) {
  file = require('./output-store').resolve(file);
  ensureDir(path.dirname(file));
  const ext = path.extname(file).toLowerCase();
  const body = ext === '.json'
    ? `${JSON.stringify(value, null, 2)}\n`
    : YAML.stringify(value);
  atomicWrite(file, body);
}

function sha256Bytes(bytes) {
  return crypto.createHash('sha256').update(bytes).digest('hex');
}

function sha256Text(text) {
  return sha256Bytes(Buffer.from(text, 'utf8'));
}

function sha256File(file) {
  file = require('./output-store').resolve(file);
  return sha256Bytes(fs.readFileSync(file));
}

function sortKeys(value) {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (value && typeof value === 'object') {
    return Object.keys(value).sort().reduce((out, key) => {
      out[key] = sortKeys(value[key]);
      return out;
    }, {});
  }
  return value;
}

function hashDefinition(value) {
  return `sha256:${sha256Text(JSON.stringify(sortKeys(value)))}`;
}

// Prefer the path relative to the actual document; migrated, cross-area
// references may instead be relative to its original (pre-move) directory.
function artifactPath(ref, baseDir = ROOT) {
  const store = require('./output-store');
  const direct = store.resolve(path.resolve(baseDir, ref));
  if (path.isAbsolute(ref) || baseDir === ROOT || fs.existsSync(direct)) return direct;
  return store.resolve(path.resolve(store.originalDirectory(baseDir), ref));
}

function resolveProjectPath(ref, baseDir = ROOT) {
  if (!ref || typeof ref !== 'string') throw new Error('PATH_REQUIRED');
  const absolute = artifactPath(ref,baseDir);
  const relative = path.relative(ROOT, absolute);
  if (relative.startsWith('..') || path.isAbsolute(relative)) {
    throw new Error(`PATH_OUTSIDE_PROJECT: ${ref}`);
  }
  return absolute;
}

// Only project top-level packet references, not evidence used for revision hashes.
function artifactReferences(artifacts) {
  return Object.fromEntries(Object.entries(artifacts).map(([key, ref]) =>
    [key, ref?.file ? { ...ref, file: resolveProjectPath(ref.file),
      ...(ref.snapshot_file ? { snapshot_file:resolveProjectPath(ref.snapshot_file) } : {}) } : ref]));
}

function id(prefix) {
  const stamp = new Date().toISOString().replace(/[-:TZ.]/g, '').slice(0, 14);
  const random = crypto.randomBytes(3).toString('hex');
  return `${prefix}-${stamp}-${random}`;
}

function listFiles(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    return entry.isDirectory() ? listFiles(full) : [full];
  });
}

function redact(value) {
  if (Array.isArray(value)) return value.map(redact);
  if (value && typeof value === 'object' && ['db-query','db-write','db-execute','database-write','sql-execute'].includes(value.action) && Object.hasOwn(value,'sql')) {
    return { action:value.action, sql:'[REDACTED]' };
  }
  if (value && typeof value === 'object') {
    return Object.keys(value).reduce((out, key) => {
      const lower = key.toLowerCase();
      if (/(password|passwd|cookie|token|secret|captcha|authorization|connectionstring|connection_string)/.test(lower)) {
        out[key] = '[REDACTED]';
      } else {
        out[key] = redact(value[key]);
      }
      return out;
    }, {});
  }
  return value;
}

module.exports = {
  ROOT,
  RUNTIME_ROOT,
  TASKS_ROOT,
  RUNS_ROOT,
  ensureDir,
  nowIso,
  readText,
  readDocument,
  parseDocument,
  writeDocument,
  atomicWrite,
  sha256Bytes,
  sha256Text,
  sha256File,
  sortKeys,
  hashDefinition,
  resolveProjectPath,
  artifactReferences,
  artifactPath,
  id,
  listFiles,
  redact,
};
