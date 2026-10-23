'use strict';

const normalize = (value) => String(value ?? '').replace(/\s+/g, ' ').trim();

function tableRecordIssues(action) {
  const issues = [];
  const keyColumns = Array.isArray(action.keyColumns) ? action.keyColumns : [];
  if (!action.selector) issues.push('selector is required');
  if (!Array.isArray(action.keyColumns) || !action.keyColumns.length
    || action.keyColumns.some((key) => typeof key !== 'string' || !key.trim())
    || new Set(action.keyColumns).size !== action.keyColumns.length) issues.push('unique keyColumns are required');
  if (!Array.isArray(action.records) || !action.records.length) issues.push('nonempty expected records are required; use expect-empty-state for empty results');
  const columns = Array.isArray(action.records) && action.records[0] && typeof action.records[0] === 'object' ? Object.keys(action.records[0]) : [];
  if (!columns.length) issues.push('expected columns are required');
  const keys = new Set();
  for (const record of Array.isArray(action.records) ? action.records : []) {
    if (!record || Array.isArray(record) || typeof record !== 'object'
      || Object.keys(record).length !== columns.length
      || columns.some((col) => !Object.hasOwn(record, col))) { issues.push('expected records must have identical columns'); continue; }
    if (Object.values(record).some((v) => typeof v !== 'string' && !(typeof v === 'number' && Number.isFinite(v)))) issues.push('expected cells must be text or finite numbers');
    if (keyColumns.some((key) => !Object.hasOwn(record, key) || !normalize(record[key]))) issues.push('each expected record requires nonempty keys');
    const key = JSON.stringify(keyColumns.map((col) => normalize(record[col])));
    if (keys.has(key)) issues.push('duplicate expected key');
    keys.add(key);
  }
  return [...new Set(issues)];
}

function assertTableRecords(headers, rows, action) {
  const issues = tableRecordIssues(action);
  if (issues.length) throw new Error(`INVALID_TABLE_RECORDS: ${issues.join('; ')}`);
  const columns = Object.keys(action.records[0]);
  for (const col of columns) {
    if (headers.filter((h) => h === col).length !== 1) throw new Error(`ASSERTION_FAILED: column missing or ambiguous: ${col}`);
  }
  if (rows.length !== action.records.length) throw new Error(`ASSERTION_FAILED: record count ${rows.length} != ${action.records.length}`);
  const keyOf = (record) => JSON.stringify(action.keyColumns.map((key) => normalize(record[key])));
  const expected = new Map(action.records.map((record) => [keyOf(record), record]));
  const seen = new Set();
  const comparisons = [];
  for (const cells of rows) {
    if (cells.length !== headers.length) throw new Error('ASSERTION_FAILED: table row width differs from headers');
    const actual = Object.fromEntries(headers.map((h, index) => [h, cells[index]]));
    const key = keyOf(actual);
    if (seen.has(key)) throw new Error(`ASSERTION_FAILED: duplicate actual key ${key}`);
    seen.add(key);
    const wanted = expected.get(key);
    if (!wanted) throw new Error(`ASSERTION_FAILED: unexpected record key ${key}`);
    for (const col of columns) {
      const value = normalize(actual[col]);
      // Empty text, percentages and formatted units must not silently become numbers.
      const equal = typeof wanted[col] === 'number'
        ? /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(value) && Number(value) === wanted[col]
        : value === normalize(wanted[col]);
      if (!equal) {
        const error = new Error(`ASSERTION_FAILED: key ${key}, column ${col}: ${JSON.stringify(value)} != ${JSON.stringify(wanted[col])}`);
        error.comparison = { key, column:col, expected:wanted[col], actual:value };
        throw error;
      }
      comparisons.push({ key, column: col, expected: wanted[col], actual: value });
    }
  }
  return { type: 'expect-table-records', row_count: rows.length, checked_columns: columns, key_columns: action.keyColumns, comparisons };
}

async function performTableRecords(page, action) {
  const issues = tableRecordIssues(action);
  if (issues.length) throw new Error(`INVALID_TABLE_RECORDS: ${issues.join('; ')}`);
  const { locatorFor } = require('./business-actions');
  const table = locatorFor(page, action.selector, action);
  if (await table.count() !== 1) throw new Error('ASSERTION_FAILED: expected exactly one table');
  if (action.adapter === 'element-ui') {
    const keys = await table.locator('thead th').evaluateAll(cells=>cells.map(c=>c.className.match(/el-table_\d+_column_\d+/)?.[0]));
    if (keys.some(k=>!k) || new Set(keys).size !== keys.length || await table.locator('[colspan]:not([colspan="1"])').count()) throw new Error('ASSERTION_FAILED: unsupported Element table columns');
    const {headersOf,rowsOf} = require('./business-actions');
    return assertTableRecords(await headersOf(table),await rowsOf(table),action);
  }
  const data = await table.evaluate((element) => ({
    headers: [...element.querySelectorAll('thead th')].map((cell) => cell.innerText),
    rows: [...element.querySelectorAll('tbody tr')].map((row) => [...row.querySelectorAll('td')].map((cell) => cell.innerText)),
    merged: !!element.querySelector('[rowspan]:not([rowspan="1"]), [colspan]:not([colspan="1"])'),
  }));
  if (data.merged) throw new Error('ASSERTION_FAILED: merged cells require a dedicated table adapter');
  return assertTableRecords(data.headers.map(normalize), data.rows, action);
}

module.exports = { tableRecordIssues, assertTableRecords, performTableRecords };
