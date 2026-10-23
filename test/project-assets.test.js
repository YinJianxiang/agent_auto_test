'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { loadProjectCatalog, loadCollection } = require('../tools/project-assets');
const { writeDocument } = require('../tools/common');

test('project catalog composes system fragments and rejects duplicate or cyclic imports', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'project-assets-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const root = path.join(dir, 'catalog.json'), a = path.join(dir, 'a.json'), b = path.join(dir, 'b.json');
  writeDocument(a, { systems: { first: { label: 'First' } } });
  writeDocument(b, { systems: { second: { label: 'Second' } } });
  writeDocument(root, { schema_version: 1, project_id: 'demo', imports: ['a.json', 'b.json'] });
  assert.deepEqual(Object.keys(loadProjectCatalog(root).systems), ['first', 'second']);
  writeDocument(b, { systems: { first: { label: 'Duplicate' } } });
  assert.throws(() => loadProjectCatalog(root), /DUPLICATE_PROJECT_CONFIG/);
  writeDocument(b, { imports: ['catalog.json'] });
  assert.throws(() => loadProjectCatalog(root), /PROJECT_ASSET_IMPORT_CYCLE/);
});

test('page and flow manifests compose fragments and reject reused IDs', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'project-collections-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const root = path.join(dir, 'pages.json'), a = path.join(dir, 'a.json'), b = path.join(dir, 'b.json');
  writeDocument(a, { pages: [{ page_id: 'a' }] });
  writeDocument(b, { pages: [{ page_id: 'b' }] });
  writeDocument(root, { includes: ['a.json', 'b.json'] });
  assert.deepEqual(loadCollection(root, 'pages').pages.map(page => page.page_id), ['a', 'b']);
  writeDocument(b, { pages: [{ page_id: 'a' }] });
  assert.throws(() => loadCollection(root, 'pages'), /DUPLICATE_OR_MISSING_PROJECT_ASSET_ID/);
});
