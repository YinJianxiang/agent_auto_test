'use strict';

const path = require('node:path');
const { readDocument } = require('./common');

function loadPart(file, stack = new Set()) {
  const resolved = path.resolve(file);
  if (stack.has(resolved)) throw new Error(`PROJECT_ASSET_IMPORT_CYCLE: ${resolved}`);
  const value = readDocument(resolved);
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(`INVALID_PROJECT_ASSET: ${resolved}`);
  const next = new Set(stack).add(resolved);
  return { value, resolved, next };
}

function mergeUnique(target, source, location) {
  for (const [key, value] of Object.entries(source)) {
    if (key === 'imports' || key === 'schema_version' || key === 'project_id') continue;
    if (!Object.hasOwn(target, key)) { target[key] = value; continue; }
    if (target[key] && value && typeof target[key] === 'object' && typeof value === 'object'
        && !Array.isArray(target[key]) && !Array.isArray(value)) mergeUnique(target[key], value, `${location}.${key}`);
    else throw new Error(`DUPLICATE_PROJECT_CONFIG: ${location}.${key}`);
  }
}

function loadProjectCatalog(file, stack = new Set()) {
  const { value, resolved, next } = loadPart(file, stack);
  const catalog = { schema_version: value.schema_version, project_id: value.project_id };
  for (const ref of value.imports || []) {
    const part = loadProjectCatalog(path.resolve(path.dirname(resolved), ref), next);
    if (part.project_id && catalog.project_id && part.project_id !== catalog.project_id) throw new Error('PROJECT_ID_MISMATCH');
    mergeUnique(catalog, part, resolved);
  }
  mergeUnique(catalog, value, resolved);
  return catalog;
}

function loadCollection(file, key, stack = new Set()) {
  const { value, resolved, next } = loadPart(file, stack);
  const collected = [];
  for (const ref of value.includes || []) collected.push(...loadCollection(path.resolve(path.dirname(resolved), ref), key, next)[key]);
  if (value[key] !== undefined && !Array.isArray(value[key])) throw new Error(`INVALID_PROJECT_COLLECTION: ${resolved}.${key}`);
  collected.push(...(value[key] || []));
  const ids = new Set();
  for (const item of collected) {
    const id = item?.id || item?.page_id;
    if (!id || ids.has(id)) throw new Error(`DUPLICATE_OR_MISSING_PROJECT_ASSET_ID: ${key}.${id || '[missing]'}`);
    ids.add(id);
  }
  return { schema_version: value.schema_version || 1, [key]: collected };
}

module.exports = { loadProjectCatalog, loadCollection };
