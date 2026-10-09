'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { actionValidationIssues, actionCapabilities, SUPPORTED_ACTIONS } = require('../tools/action-contract');

test('generic table, download, file and permission actions are part of the contract', () => {
  for (const action of ['expect-table-columns', 'expect-table-row-count', 'expect-cell-value', 'download', 'assert-download', 'expect-file-columns', 'expect-file-row-count', 'expect-file-cell-type', 'expect-permission-denied']) assert.ok(SUPPORTED_ACTIONS.has(action));
  assert.deepEqual(actionValidationIssues([
    { action: 'expect-table-columns', columns: ['A'] },
    { action: 'expect-table-row-count', minRows: 0 },
    { action: 'download', selector: 'button' },
    { action: 'expect-file-cell-type', type: 'number', fileFrom: 'download' },
  ]), []);
  assert.ok(actionCapabilities([{ action: 'download' }, { action: 'expect-permission-denied' }]).includes('file-read'));
});

test('new assertion actions fail validation when their oracle is missing', () => {
  const issues = actionValidationIssues([{ action: 'expect-table-columns' }, { action: 'download' }, { action: 'assert-download' }]);
  assert.equal(issues.length, 3);
});
