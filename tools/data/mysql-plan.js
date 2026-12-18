'use strict';
const { assertReadOnlySql, assertWriteSql } = require('../database');
const { targets } = require('./config');

class DataError extends Error {
  constructor(code, status = 'DENIED') { super(code); this.status = status; }
}
function check(ok, code = 'INVALID_INPUT') { if (!ok) throw new DataError(code); }
function shape(obj, keys) {
  check(obj && typeof obj === 'object' && !Array.isArray(obj) && Object.keys(obj).every(k => keys.includes(k)));
}
function quote(name) {
  check(typeof name === 'string' && /^[A-Za-z_][A-Za-z_0-9]{0,63}$/.test(name)
    && !['__proto__', 'constructor', 'prototype'].includes(name.toLowerCase()), 'INVALID_IDENTIFIER');
  return '`' + name + '`';
}
function column(name) {
  check(typeof name === 'string' && name.split('.').length <= 2);
  return name.split('.').map(quote).join('.');
}
function list(items, max = 100) {
  check(Array.isArray(items) && items.length > 0 && items.length <= max);
  return items;
}
function cell(v) {
  check(v === null || ['string', 'boolean'].includes(typeof v) || (Number.isFinite(v) && Math.abs(v) <= Number.MAX_SAFE_INTEGER));
  return v;
}
function mapping(obj) {
  check(obj && typeof obj === 'object' && !Array.isArray(obj));
  const names = list(Object.keys(obj));
  check(new Set(names.map(n => n.toLowerCase())).size === names.length);
  for (const name of names) { quote(name); cell(obj[name]); }
  return names;
}
function predicate(where, params, field = quote) {
  check(where && typeof where === 'object' && !Array.isArray(where) && Object.keys(where).length, 'WHERE_REQUIRED');
  return list(Object.entries(where)).map(([k, v]) => {
    const values = Array.isArray(v) ? list(v, 1000) : [v];
    for (const x of values) {
      check(cell(x) !== null, 'INVALID_CONDITION');
      // Bind comparisons as strings to avoid numeric comparison of text columns.
      params.push(String(typeof x === 'boolean' ? Number(x) : x));
    }
    return field(k) + (values.length === 1 ? ' = ?' : ` IN (${values.map(() => '?').join(', ')})`);
  }).join(' AND ');
}
function limit(value, max, min = 1) {
  check(Number.isSafeInteger(value) && value >= min && value <= max, 'INVALID_LIMIT');
  return value;
}
const { secretKey } = require('./mysql-redact');
function select(input, max, objects) {
  shape(input, ['table','columns','joins','where','groupBy','orderBy','limit','offset']);
  const params = [], fields = [];
  const columns = input.columns === undefined ? '*' : list(input.columns).map(item => {
    if (typeof item === 'string') { fields.push(item.split('.').pop()); return column(item); }
    shape(item, ['fn','column','as']);
    check(['COUNT','SUM','AVG','MIN','MAX'].includes(item.fn));
    const arg = item.fn === 'COUNT' && item.column === '*' ? '*' : column(item.column);
    check(!secretKey(item.column), 'SENSITIVE_AGGREGATE');
    fields.push(item.as);
    return `${item.fn}(${arg}) AS ${quote(item.as)}`;
  }).join(', ');
  check(new Set(fields.map(k => k.toLowerCase())).size === fields.length, 'DUPLICATE_FIELD');
  let sql = `SELECT ${columns} FROM ${quote(input.table)}`;
  objects.push(input.table);
  if (input.joins !== undefined) for (const join of list(input.joins, 8)) {
    shape(join, ['table','type','left','right']);
    const { type = 'INNER' } = join;
    check(input.columns && ['INNER','LEFT'].includes(type));
    sql += ` ${type} JOIN ${quote(join.table)} ON ${column(join.left)} = ${column(join.right)}`;
    objects.push(join.table);
  }
  if (input.where !== undefined) sql += ' WHERE ' + predicate(input.where, params, column);
  if (input.groupBy !== undefined) sql += ' GROUP BY ' + list(input.groupBy).map(column).join(', ');
  if (input.orderBy !== undefined) sql += ' ORDER BY ' + list(input.orderBy).map(order => {
    shape(order, ['column','direction']);
    const { direction = 'ASC' } = order;
    check(['ASC','DESC'].includes(direction));
    return `${column(order.column)} ${direction}`;
  }).join(', ');
  const { limit: count = Math.min(100, max), offset = 0 } = input;
  sql += ` LIMIT ${limit(count, max) + 1} OFFSET ${limit(offset, 1000000, 0)}`;
  assertReadOnlySql(sql);
  return { sql, params, count };
}
function writeStep(step, allowed, max, objects) {
  const { op, table, rows, where, values, expected } = step || {};
  check(['insert','update','delete'].includes(op));
  const target = quote(table);
  objects.push(table);
  check(allowed.includes(table), 'TABLE_DENIED');
  const common = ['op','table','expected'];
  if (expected !== undefined) limit(expected, max, 0);
  if (op === 'insert') {
    shape(step, [...common,'rows','identity']);
    if (step.identity !== undefined) {
      mapping(step.identity);
      check(step.rows?.length === 1 && Object.entries(step.identity).every(([k,v])=>v!==null && step.rows[0]?.[k]===v),'IDENTITY_MISMATCH');
    }
    check(Array.isArray(rows) && rows.length <= max, 'ROW_LIMIT');
    const inserts = list(rows, max).map(row => {
      const keys = mapping(row);
      const sql = `INSERT INTO ${target} (${keys.map(quote).join(', ')}) VALUES (${keys.map(() => '?').join(', ')})`;
      return { sql: assertWriteSql(sql), params: Object.values(row), row };
    });
    return { op, table, target, inserts, identity:step.identity, expected: expected ?? rows.length };
  }
  shape(step, [...common, 'where', ...(op === 'update' ? ['values'] : [])]);
  const params = [], filter = predicate(where, params);
  const prefix = op === 'delete' ? `DELETE FROM ${target}` :
    `UPDATE ${target} SET ` + mapping(values).map(k => `${quote(k)} = ?`).join(', ');
  return { op, table, target, prefix, values, filter, params, expected };
}
const writes = ['insert','update','delete','batch'];
const commands = ['tables','describe','schema','indexes','query', ...writes];
function plan(action, input, { env, timeout }, audit) {
  check(commands.includes(action), 'INVALID_COMMAND');
  const node = targets('mysql', env).nodes?.[0];
  check(node, 'MYSQL_CONFIG_MISSING');
  const objects = audit.objects = [];
  const totalTimeout = limit(Number(env.DATA_MYSQL_TOTAL_TIMEOUT_MS || 60000), 600000, 100);
  const base = { action, node, timeout, totalTimeout };
  if (writes.includes(action)) {
    check(env.DATA_ENVIRONMENT === 'market-admin-test' && env.DATA_MYSQL_WRITE === 'true', 'WRITE_DISABLED');
    check(env.DATA_MYSQL_WRITE_TARGET === `${node.host}:${node.port}/${node.database}`, 'TARGET_DENIED');
    const allowed = (env.DATA_MYSQL_WRITE_TABLES || '').split(',').map(k => k.trim()).filter(Boolean);
    allowed.forEach(quote);
    const max = limit(Number(env.DATA_MYSQL_MAX_AFFECTED || 50), 1000);
    if (action === 'batch') shape(input, ['steps']);
    else check(input && !Object.hasOwn(input, 'op'));
    const steps = (action === 'batch' ? list(input.steps) : [{ ...input, op: action }])
      .map(step => writeStep(step, allowed, max, objects));
    check(steps.reduce((n,s) => n + (s.inserts?.length || 0), 0) <= max, 'ROW_LIMIT');
    const uniqueIndexes = new Map();
    for (const entry of (env.DATA_MYSQL_UNIQUE_INDEXES || '').split(',').filter(Boolean)) {
      const parts = entry.trim().split(':');
      check(parts.length === 2 && !uniqueIndexes.has(parts[0]), 'INVALID_UNIQUE_INDEX');
      parts.forEach(quote);
      uniqueIndexes.set(...parts);
    }
    return { ...base, max, steps, uniqueIndexes };
  }
  const max = limit(Number(env.DATA_MYSQL_MAX_ROWS || 500), 5000);
  if (action === 'query') return { ...base, ...select(input, max, objects) };
  if (action === 'tables') return { ...base, sql: 'SHOW TABLES', count: max };
  const target = quote(input.table);
  objects.push(input.table);
  const sql = { describe: 'DESCRIBE ', schema: 'SHOW CREATE TABLE ', indexes: 'SHOW INDEX FROM ' }[action] + target;
  return { ...base, sql, count: max };
}
module.exports = { DataError, check, quote, predicate, plan, commands, writes };
