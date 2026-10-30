'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { buildIndex } = require('../tools/browser-scan-index');

test('browser scan index builds page, navigation, api and architecture artifacts', () => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'browser-scan-index-'));
  const rawFile = path.join(temp, 'raw.json');
  fs.writeFileSync(rawFile, JSON.stringify({
    schema_version: 1,
    scan_id: 'browser-scan-test',
    scan_mode: 'full-safe',
    entry_url: 'http://example.test/app',
    completed_at: '2026-09-23T00:00:00.000Z',
    pages: [
      {
        title: '计划列表',
        url: 'http://example.test/app#/plans',
        menu_path: ['广告投放', '计划管理'],
        controls: [{ type: 'button', label: '查询' }],
        tables: [{ label: '计划表', columns: ['名称', '状态'] }],
        network: [{ method: 'GET', url: '/api/plans', triggered_by: '页面加载' }],
      },
    ],
  }), 'utf8');
  const result = buildIndex(rawFile, path.join(temp, 'output'));
  assert.equal(result.manifest.statistics.pages, 1);
  assert.equal(result.manifest.statistics.api_mappings, 1);
  assert.ok(fs.existsSync(path.join(result.current_root, 'pages.json')));
  assert.match(fs.readFileSync(path.join(result.current_root, 'architecture.md'), 'utf8'), /系统浏览器运行时架构/);
  assert.doesNotMatch(fs.readFileSync(path.join(result.current_root, 'architecture.md'), 'utf8'), /智投/);
  assert.match(fs.readFileSync(path.join(result.current_root, 'architecture.md'), 'utf8'), /计划列表/);
});
