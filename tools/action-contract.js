'use strict';

const { BUSINESS_ACTIONS } = require('./business-actions');
const { tableRecordIssues } = require('./table-records');

const WRITE_ACTIONS = new Set(['click', 'fill', 'press', 'select-option', 'check', 'uncheck', 'upload']);
const READ_ONLY_HTTP_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);
const DIRECT_DB_WRITE_ACTIONS = new Set(['db-write', 'db-execute', 'database-write', 'sql-execute']);
const ASSERTION_ACTIONS = new Set([
  'assert-data', 'expect-table-records',
  'expect-visible', 'expect-text', 'expect-value', 'expect-url', 'expect-table-columns', 'expect-table-row-count',
  'expect-cell-value', 'expect-empty-state', 'expect-error-message', 'expect-permission-denied',
  'expect-file-columns', 'expect-file-row-count', 'expect-file-cell-type',
  'expect-file-records',
]);
const SUPPORTED_ACTIONS = new Set([
  'goto', 'goto-system', 'click', 'fill', 'press', 'select-option', 'check', 'uncheck', 'wait',
  ...ASSERTION_ACTIONS, 'screenshot', 'download', 'assert-download',
  'api-request', 'mock-response', 'db-query', 'wait-for-state', 'upload',
  ...DIRECT_DB_WRITE_ACTIONS,
  ...BUSINESS_ACTIONS,
]);

function actionCapabilities(actions = []) {
  const caps = new Set();
  for (const action of actions) {
    if (action.capability) caps.add(action.capability);
    if (WRITE_ACTIONS.has(action.action)) caps.add('ui-write');
    if (action.action === 'api-request') {
      const method = String(action.method || 'GET').toUpperCase();
      if (!READ_ONLY_HTTP_METHODS.has(method)) caps.add('api-write');
    }
    if (action.action === 'mock-response') caps.add('frontend-mock');
    if (['db-query','assert-data'].includes(action.action)) caps.add('db-read');
    if (action.action === 'download' || action.action === 'assert-download') caps.add('file-read');
    if (action.action === 'upload') caps.add('file-read');
    if (action.action === 'expect-file-records') caps.add('file-read');
    if (action.action === 'expect-permission-denied') caps.add('permission-check');
    if (['set-date-range', 'remote-select', 'expect-remote-options', 'click-section-button'].includes(action.action)) caps.add('ui-write');
    if (['capture-download', 'inspect-workbook'].includes(action.action)) caps.add('file-read');
    if (['mock-network', 'mock-network-delay'].includes(action.action)) caps.add('fault-injection');
    if (DIRECT_DB_WRITE_ACTIONS.has(action.action)) caps.add('direct-db-write');
  }
  return [...caps];
}

function actionValidationIssues(actions = []) {
  const issues = [];
  actions.forEach((action, index) => {
    const prefix = `action[${index}]`;
    if (!action || typeof action !== 'object') {
      issues.push(`${prefix} must be an object`);
      return;
    }
    if (!SUPPORTED_ACTIONS.has(action.action)) issues.push(`${prefix} unsupported action: ${action.action || '(missing)'}`);
    if (action.action === 'assert-data') {
      if (!require('./data-assertion').valid(action)) issues.push(`${prefix} DATA_ASSERT_INVALID`);
      return;
    }
    if (action.action === 'wait-for-state') issues.push(...require('./state-wait').waitIssues(action).map(issue => `${prefix} ${issue}`));
    if (action.action === 'upload') {
      if (!action.selector || !Array.isArray(action.files) || !action.files.length) issues.push(`${prefix} upload requires selector and files`);
      else for (const file of action.files) {
        try {
          const actual = require('node:fs').realpathSync(require('./common').resolveProjectPath(file));
          require('./common').resolveProjectPath(actual);
          if (!require('node:fs').statSync(actual).isFile()) throw Error();
        }
        catch { issues.push(`${prefix} upload file must exist inside project`); }
      }
    }
    if (action.selector?.catalog) {
      try { require('./page-controls').loadControl(action.selector); }
      catch (error) { issues.push(`${prefix} ${error.message}`); }
      if (action.repeat !== undefined && action.repeat !== 1) issues.push(`${prefix} bound controls cannot repeat writes`);
    }
    if (action.created_resource && (action.action !== 'api-request' || String(action.method || 'GET').toUpperCase() !== 'POST'
      || typeof action.created_resource.kind !== 'string' || !action.created_resource.kind.trim()
      || typeof action.created_resource.id_path !== 'string' || !action.created_resource.id_path.trim())) issues.push(`${prefix} created_resource requires POST, kind and id_path`);
    if (action.action === 'expect-remote-options') {
      for (const key of ['selector','response_path_suffix','search_field','search','id_field']) if (!action[key]) issues.push(`${prefix} ${key} is required`);
      if (![action.present,action.absent].some(v=>Array.isArray(v)&&v.length)) issues.push(`${prefix} present or absent expectations are required`);
    }
    if (action.action === 'expect-table-records') issues.push(...tableRecordIssues(action).map((issue) => `${prefix} ${issue}`));
    if (DIRECT_DB_WRITE_ACTIONS.has(action.action) && !action.sql) issues.push(`${prefix} ${action.action}.sql is required`);
    if (action.action === 'goto-system' && !action.system) issues.push(`${prefix} goto-system.system is required`);
    if (action.action === 'api-request' && !action.url) issues.push(`${prefix} api-request.url is required`);
    if (['api-request', 'db-query'].includes(action.action) && action.expect?.records !== undefined) {
      issues.push(...require('./record-oracle').recordOracleIssues(action.expect.records).map(issue => `${prefix} ${issue}`));
    }
    if (action.action === 'mock-response' && !(action.url || action.pattern)) issues.push(`${prefix} mock-response.url or pattern is required`);
    if (action.action === 'db-query' && !action.sql) issues.push(`${prefix} db-query.sql is required`);
    if (action.action === 'expect-table-columns' && (!action.columns || !Array.isArray(action.columns) || action.columns.length === 0)) issues.push(`${prefix} expect-table-columns.columns is required`);
    if (action.action === 'expect-table-row-count' && action.rowCount === undefined && action.minRows === undefined && action.maxRows === undefined) issues.push(`${prefix} rowCount, minRows or maxRows is required`);
    if (action.action === 'expect-cell-value' && action.value === undefined && action.includes === undefined) issues.push(`${prefix} expect-cell-value.value or includes is required`);
    if (action.action === 'expect-empty-state' && !(action.selector || action.text || action.tables)) issues.push(`${prefix} expect-empty-state.selector or text is required`);
    if (action.action === 'expect-error-message' && !(action.selector || action.text)) issues.push(`${prefix} expect-error-message.selector or text is required`);
    if (action.action === 'expect-permission-denied' && !(action.selector || action.text || action.urlIncludes || action.status)) issues.push(`${prefix} permission denial oracle is required`);
    if (action.action === 'download' && !action.selector) issues.push(`${prefix} download.selector is required`);
    if (action.action === 'assert-download' && !action.saveAs) issues.push(`${prefix} assert-download.saveAs is required`);
    if (action.action === 'expect-file-columns' && (!action.columns || !Array.isArray(action.columns) || action.columns.length === 0)) issues.push(`${prefix} expect-file-columns.columns is required`);
    if (action.action === 'expect-file-row-count' && action.rowCount === undefined && action.minRows === undefined && action.maxRows === undefined) issues.push(`${prefix} file rowCount, minRows or maxRows is required`);
    if (action.action === 'expect-file-cell-type' && !action.type) issues.push(`${prefix} expect-file-cell-type.type is required`);
    if (action.action === 'expect-file-records') {
      if (!(action.fileFrom || action.saveAs)) issues.push(`${prefix} file result is required`);
      issues.push(...tableRecordIssues({...action,selector:action.fileFrom||action.saveAs||'workbook'}).map(issue=>`${prefix} ${issue}`));
    }
  });
  return issues;
}

module.exports = {
  ASSERTION_ACTIONS,
  DIRECT_DB_WRITE_ACTIONS,
  SUPPORTED_ACTIONS,
  actionCapabilities,
  actionValidationIssues,
};
