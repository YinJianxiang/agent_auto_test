'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { assertTableRecords } = require('../tools/table-records');
const { actionValidationIssues } = require('../tools/action-contract');
const action = require('./fixtures/material-rule.json').cases[0].actions[0];
const headers = Object.keys(action.records[0]);
const rows = () => action.records.map((record) => headers.map((h) => String(record[h])));

test('matches independent expected records by key regardless of row ordering', () => {
  assert.deepEqual(actionValidationIssues([action]), []);
  assert.equal(assertTableRecords(headers, rows().reverse(), action).row_count, 8);
});

test('rejects wrong thresholds, OR logic, wrong metrics, emptiness, missing and duplicate records', () => {
  const variants = [
    (r) => { r[1][3] = '是'; return r; }, // cost == 10 must not pass
    (r) => { r[3][3] = '是'; return r; }, // IAA ROI == 0.2
    (r) => { r[6][4] = '是'; return r; }, // IAP ROI == 0.4
    (r) => { r[0][3] = '是'; return r; }, // only ROI condition satisfied
    (r) => { r[2][3] = '是'; return r; }, // only cost condition satisfied
    (r) => { r[7][2] = '0.01'; return r; },
    () => [], (r) => r.slice(1), (r) => { r[1] = [...r[0]]; return r; },
    (r) => { r[7][0] = 'unknown'; return r; },
    (r) => { r[1][1] = ''; return r; },
  ];
  for (const mutate of variants) assert.throws(() => assertTableRecords(headers, mutate(rows()), action), /ASSERTION_FAILED/);
  assert.throws(() => assertTableRecords(headers.map((h) => h === 'ROI' ? 'wrong' : h), rows(), action), /column missing/);
});

test('invalid expectations cannot create a vacuous passing assertion', () => {
  for (const patch of [{ records: [] }, { keyColumns: [] }, { records: [action.records[0], action.records[0]] }, { records: [{}] }]) {
    assert.ok(actionValidationIssues([{ ...action, ...patch }]).length > 0);
  }
});
