'use strict';

const { tableRecordIssues, assertTableRecords } = require('./table-records');

function recordOracleIssues(spec) {
  if (!spec || !Array.isArray(spec.rows)) return ['expected records.rows must be an array'];
  if (!spec.rows.length) return [];
  return tableRecordIssues({ selector: 'response-records', keyColumns: spec.keyColumns, records: spec.rows });
}

function assertObjectRecords(rows, spec) {
  const issues = recordOracleIssues(spec);
  if (issues.length) throw new Error(`INVALID_RECORD_ORACLE: ${issues.join('; ')}`);
  if (!Array.isArray(rows)) throw new Error('ASSERTION_FAILED: response records are not an array');
  if (!spec.rows.length) {
    if (rows.length) throw new Error(`ASSERTION_FAILED: record count ${rows.length} != 0`);
    return { row_count: 0, comparisons: [] };
  }
  const columns = Object.keys(spec.rows[0]);
  for (const row of rows) if (!row || columns.some(column => !Object.hasOwn(row, column))) throw new Error('ASSERTION_FAILED: response record field is missing');
  return assertTableRecords(columns, rows.map(row => columns.map(column => row[column])), {
    selector: 'response-records', keyColumns: spec.keyColumns, records: spec.rows });
}

module.exports = { recordOracleIssues, assertObjectRecords };
