'use strict';

const { mysqlConnectionOptions } = require('./database');
const identifier = value => typeof value === 'string' && /^[A-Za-z_][A-Za-z0-9_]*$/.test(value);
const quote = value => { if (!identifier(value)) throw Error('FIXTURE_QUALITY_IDENTIFIER'); return '`' + value + '`'; };
const scalar = value => value !== null && ['string', 'number', 'boolean'].includes(typeof value);
const mapping = value => value && !Array.isArray(value) && typeof value === 'object' && Object.keys(value).length > 0;
const fail = code => { throw Error('FIXTURE_QUALITY_' + code); };

function readinessMode(policy) {
  const mode = policy.readiness_mode ?? 'direct-database';
  if (!['direct-database', 'business-readers'].includes(mode)) fail('READINESS_MODE_INVALID');
  return mode;
}

function validateValues(row, constraints = {}, partial = false) {
  for (const [column, rule] of Object.entries(constraints)) {
    if (partial && !Object.hasOwn(row, column)) continue;
    const value = row[column];
    if (partial && typeof value === 'string' && value.includes('${FIXTURE:')) continue;
    const text = String(value ?? '');
    if (!scalar(value) || rule.format === 'positive-integer' && (!/^[1-9]\d*$/.test(text)
        || typeof value === 'number' && !Number.isSafeInteger(value))
      || rule.format === 'nonempty' && !text.trim()
      || rule.format === 'pattern' && !new RegExp(rule.pattern).test(text)) fail('VALUE_INVALID:' + column);
  }
}

function readerConnection(policy, name) {
  if (!identifier(name) || !Object.hasOwn(policy.readers || {}, name)) fail('READER_NOT_CONFIGURED');
  const config = policy.readers[name];
  const connection = config.driver === 'sqlite-memory-test'
    ? { host:config.host, database:config.database, driver:config.driver }
    : mysqlConnectionOptions({ database:config });
  if (typeof connection === 'string' || !connection.host || !connection.database) fail('EXPLICIT_READER_REQUIRED');
  return connection;
}

function validateQuality(fixture, table, policy) {
  if (table.quality !== undefined && table.quality !== 'business-like') fail('MODE_UNSUPPORTED');
  const business = table.quality === 'business-like';
  if (business && (!fixture.baseline || !mapping(table.constraints) || !table.references?.length
    || !table.unique_columns?.length)) fail('BUSINESS_CONTRACT_REQUIRED');
  for (const [column, rule] of Object.entries(table.constraints || {})) {
    if (!identifier(column) || !rule || !['positive-integer', 'nonempty', 'pattern'].includes(rule.format)) fail('CONSTRAINT_INVALID');
    if (rule.format === 'pattern') {
      if (typeof rule.pattern !== 'string' || !rule.pattern.startsWith('^') || !rule.pattern.endsWith('$')) fail('PATTERN_MUST_BE_ANCHORED');
      try { new RegExp(rule.pattern); } catch { fail('PATTERN_INVALID'); }
    }
  }
  if (fixture.baseline) {
    if (!mapping(fixture.baseline.where) || Object.entries(fixture.baseline.where).some(([k, v]) => !identifier(k) || !scalar(v))
      || !Array.isArray(table.mutable_columns) || table.mutable_columns.some(k => !identifier(k))) fail('BASELINE_INVALID');
    if (fixture.rows.some(row => Object.keys(row).some(k => !table.mutable_columns.includes(k)))) fail('BASELINE_CHANGE_NOT_ALLOWED');
  }
  for (const reference of table.references || []) {
    if (!identifier(reference.table) || !mapping(reference.columns)
      || Object.entries(reference.columns).some(([from, to]) => !identifier(from) || !identifier(to))
      || reference.where !== undefined && (!mapping(reference.where) || Object.entries(reference.where).some(([k,v]) => !identifier(k) || !scalar(v)))) fail('REFERENCE_INVALID');
  }
  if (table.unique_columns !== undefined && (!Array.isArray(table.unique_columns) || table.unique_columns.some(k => !identifier(k)))) fail('UNIQUE_COLUMNS_INVALID');
  if (readinessMode(policy) === 'business-readers') {
    for (const name of table.required_readers || []) {
      readerConnection(policy, name);
      if (!fixture.checks?.some(check => check.reader === name && check.rowCount > 0)) fail('READER_CHECK_REQUIRED:' + name);
    }
    for (const check of fixture.checks || []) if (check.reader !== undefined) readerConnection(policy, check.reader);
  }
  for (const row of fixture.rows) validateValues(row, table.constraints, true);
}

async function loadBaseline(connection, fixture, table) {
  if (!fixture.baseline) return {};
  const entries = Object.entries(fixture.baseline.where);
  const [rows] = await connection.query('SELECT * FROM ' + quote(table.name) + ' WHERE '
    + entries.map(([key]) => quote(key) + ' = ?').join(' AND ') + ' LIMIT 2', entries.map(([, value]) => value));
  if (rows.length !== 1) fail('BASELINE_NOT_UNIQUE_OR_MISSING');
  const row = { ...rows[0] }; delete row[table.lease_column];
  if (fixture.generated_id) delete row[fixture.generated_id];
  return row;
}

async function verifyRow(connection, row, table, generatedId) {
  const constraints = { ...table.constraints };
  if (generatedId && !Object.hasOwn(row, generatedId)) delete constraints[generatedId];
  validateValues(row, constraints);
  for (const reference of table.references || []) {
    const predicates = [], params = [];
    for (const [from, to] of Object.entries(reference.columns)) {
      if (!scalar(row[from])) fail('REFERENCE_VALUE_MISSING:' + from);
      predicates.push(quote(to) + ' = ?'); params.push(row[from]);
    }
    for (const [column, value] of Object.entries(reference.where || {})) { predicates.push(quote(column) + ' = ?'); params.push(value); }
    const [rows] = await connection.query('SELECT 1 AS present FROM ' + quote(reference.table) + ' WHERE ' + predicates.join(' AND ') + ' LIMIT 2', params);
    if (rows.length !== 1) fail('REFERENCE_MISSING_OR_AMBIGUOUS');
  }
  for (const column of table.unique_columns || []) {
    if (column === generatedId && !Object.hasOwn(row, column)) continue;
    if (!scalar(row[column])) fail('UNIQUE_VALUE_MISSING:' + column);
    const [rows] = await connection.query('SELECT 1 AS present FROM ' + quote(table.name) + ' WHERE ' + quote(column) + ' = ? LIMIT 1', [row[column]]);
    if (rows.length) fail('IDENTIFIER_COLLISION:' + column);
  }
}

module.exports = { validateQuality, validateValues, loadBaseline, verifyRow, readerConnection, readinessMode };
