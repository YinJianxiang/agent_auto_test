'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { buildBusinessKnowledge, loadBusinessKnowledge, statusBusinessKnowledge } = require('../tools/business-knowledge');

function write(file, content) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content, 'utf8');
}

test('business knowledge is generated from cached source and browser evidence', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'harness-knowledge-'));
  const sourceFile = path.join(root, 'source-catalog.yaml');
  const browserFile = path.join(root, 'browser-evidence.json');
  const catalogFile = path.join(root, 'system-catalog.yaml');
  const outputFile = path.join(root, 'business-knowledge.yaml');
  write(sourceFile, `schema_version: 1\ngenerated_at: 2026-09-20T00:00:00Z\nsource_root: D:/Project/market\nmethod: deterministic-source-scan-with-evidence\nprojects:\n  - id: intelligent\n    kind: frontend\n    source_path: D:/Project/market/intelligent\n    git_revision: abc\n    file_count: 1\n    assets:\n      routes:\n        - { project: intelligent, file: router.ts, line: 1, snippet: "path /demo", value: /demo }\n      business_terms:\n        - { project: intelligent, file: page.vue, line: 2, snippet: "过程管理", term: 过程管理 }\n      ui_contracts: []\n      ui_labels: []\n      components: []\n      api_calls: []\n      api_endpoints: []\n      controller_mappings: []\n      sql_statements: []\n      table_references: []\n      permissions: []\n      java_stereotypes: []\nmissing_projects: []\n`);
  write(browserFile, JSON.stringify({ schema_version: 1, captured_at: '2026-09-20', title: '点众智投系统', url: 'http://test/newdz/home', route: '#/newdz/processmanage/bytedance/kanban', system: 'dasheng', controls: [{ label: '查询', type: 'button' }], tables: [{ id: 'process', columns: ['日期'] }] }, null, 2));
  write(catalogFile, `schema_version: 1\nproject_id: demo\nintelligence:\n  source_catalog: ${sourceFile.replaceAll('\\', '/')}\n  browser_evidence: ${browserFile.replaceAll('\\', '/')}\nsystems:\n  dasheng:\n    label: 大圣系统\nruntime:\n  dasheng:\n    baseURL: http://test/newdz\npages:\n  process:\n    system: dasheng\n    route: '#/newdz/processmanage/bytedance/kanban'\nnavigation: {}\n`);

  const knowledge = buildBusinessKnowledge({ catalog: catalogFile, output: outputFile });
  assert.equal(knowledge.method.source_scan_on_requirement_run, false);
  assert.equal(knowledge.facts.browser_observations[0].route, '#/newdz/processmanage/bytedance/kanban');
  assert.ok(knowledge.facts.business_terms.some((item) => item.term === '过程管理'));
  assert.equal(loadBusinessKnowledge(outputFile).__stale, false);
  assert.equal(statusBusinessKnowledge(outputFile).status, 'ready-for-requirement-enrichment');
});

test('knowledge status detects changed evidence without rescanning source', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'harness-knowledge-stale-'));
  const sourceFile = path.join(root, 'source.yaml');
  const browserFile = path.join(root, 'browser.json');
  const catalogFile = path.join(root, 'catalog.yaml');
  const outputFile = path.join(root, 'knowledge.yaml');
  write(sourceFile, 'schema_version: 1\nprojects: []\n');
  write(browserFile, '{"schema_version":1,"system":"dasheng"}');
  write(catalogFile, `schema_version: 1\nproject_id: demo\nintelligence:\n  source_catalog: ${sourceFile.replaceAll('\\', '/')}\n  browser_evidence: ${browserFile.replaceAll('\\', '/')}\nsystems: {}\nruntime: {}\npages: {}\nnavigation: {}\n`);
  buildBusinessKnowledge({ catalog: catalogFile, output: outputFile });
  fs.appendFileSync(browserFile, '\n');
  const status = statusBusinessKnowledge(outputFile);
  assert.equal(status.status, 'stale-snapshot-use-refresh-to-update');
  assert.equal(status.provenance.find((item) => item.asset === 'browser_evidence').status, 'changed');
});
