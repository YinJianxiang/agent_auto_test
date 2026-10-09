'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const XLSX = require('xlsx');
const { performFileAction } = require('../tools/playwright-runner');

test('file actions validate exported spreadsheet schema, row count and cell type', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'harness-xlsx-'));
  const file = path.join(dir, 'report.xlsx');
  const sheet = XLSX.utils.aoa_to_sheet([['名称', '数量'], ['demo', 3]]);
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, sheet, 'Sheet1');
  XLSX.writeFile(book, file);
  const context = { values: { export: { path: file } } };
  assert.deepEqual((await performFileAction({ action: 'expect-file-columns', fileFrom: 'export', columns: ['名称', '数量'] }, context)).columns, ['名称', '数量']);
  assert.equal((await performFileAction({ action: 'expect-file-row-count', fileFrom: 'export', rowCount: 1 }, context)).row_count, 1);
  assert.equal((await performFileAction({ action: 'expect-file-cell-type', fileFrom: 'export', row: 1, column: '数量', type: 'number' }, context)).cell_type, 'number');
});

