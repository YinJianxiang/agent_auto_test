'use strict';
const {mysqlOptions,mysqlClient,closeMysql}=require('./clients');
const { performance } = require('node:perf_hooks');
const { assertWriteSql } = require('../database');
const { DataError, check, quote, predicate } = require('./mysql-plan');
const { redact, maskDDL, secretKey } = require('./mysql-redact');

async function requireVisibility(db) {
  // A referencing table can live in another schema. Scoped grants, role names
  // and an empty information_schema response cannot prove complete visibility.
  const privileges = new Set();
  for (const row of await db('SHOW GRANTS')) {
    const grant = Object.values(row)[0];
    check(typeof grant === 'string' && !/^REVOKE\b/i.test(grant), 'METADATA_VISIBILITY_REQUIRED');
    const global = /^GRANT ([A-Z_, ]+) ON \*\.\* TO /i.exec(grant);
    if (global) for (const p of global[1].split(',')) privileges.add(p.trim().toUpperCase());
  }
  check(privileges.has('ALL PRIVILEGES') || (privileges.has('SELECT') && privileges.has('TRIGGER')),
    'METADATA_VISIBILITY_REQUIRED');
}
function publicResult(plan, rows) {
  const output = rows.slice(0, plan.count).map(row => {
    if (plan.action === 'schema') {
      // DDL may contain literal credentials in defaults, comments or connection options.
      return Object.fromEntries(Object.entries(row).map(([k,v]) => [k, maskDDL(v)]));
    }
    if (plan.action === 'describe') return redact({ ...row, Type: maskDDL(row.Type),
      Default: secretKey(String(row.Field)) ? '[REDACTED]' : row.Default });
    if (plan.action === 'indexes') return redact(Object.fromEntries(Object.entries(row)
      .filter(([k]) => !/expression|comment/i.test(k))));
    return redact(row);
  });
  return { rows: output, rowCount: output.length, truncated: rows.length > output.length };
}
function verify(ok, message = 'VERIFICATION_FAILED') {
  if (!ok) throw new DataError(message, 'FAILED');
}
function same(actual, expected) {
  if (expected === null || actual == null) return actual === expected;
  if (typeof expected === 'boolean') return String(actual) === String(Number(expected));
  if (typeof expected === 'number') return String(actual).trim() !== '' && Number(actual) === expected;
  return String(actual) === expected;
}
async function metadata(db, target, table, database, fallback) {
  // Hold a metadata lock until commit; do not rely on a pre-transaction engine lookup.
  await db(`SELECT * FROM ${target} LIMIT 0`);
  const info = await db(`SELECT ENGINE AS engine FROM information_schema.TABLES
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND DATABASE() = ? AND TABLE_TYPE = 'BASE TABLE'`, [table, database]);
  check(info.length === 1 && info[0].engine === 'InnoDB', 'INNODB_REQUIRED');
  const indirect = await db(`SELECT 1 FROM information_schema.TRIGGERS WHERE EVENT_OBJECT_SCHEMA = DATABASE() AND EVENT_OBJECT_TABLE = ?
    UNION ALL SELECT 1 FROM information_schema.REFERENTIAL_CONSTRAINTS WHERE UNIQUE_CONSTRAINT_SCHEMA = DATABASE()
    AND REFERENCED_TABLE_NAME = ? AND (DELETE_RULE IN ('CASCADE','SET NULL') OR UPDATE_RULE IN ('CASCADE','SET NULL')) LIMIT 1`, [table, table]);
  check(!indirect.length, 'INDIRECT_WRITE_DENIED');
  const columns = await db(`DESCRIBE ${target}`);
  let keys = columns.filter(c => c.Key === 'PRI');
  if (!keys.length && fallback) {
    const index = (await db(`SHOW INDEX FROM ${target}`)).filter(r => r.Key_name === fallback)
      .sort((a,b) => a.Seq_in_index - b.Seq_in_index);
    check(index.length && index.every((r,i) => Number(r.Non_unique) === 0 && Number(r.Seq_in_index) === i+1
      && r.Column_name && !r.Expression && r.Sub_part == null && r.Visible !== 'NO'), 'UNSAFE_UNIQUE_INDEX');
    keys = index.map(r => columns.find(c => c.Field === r.Column_name));
    check(keys.every(Boolean), 'UNSAFE_UNIQUE_INDEX');
  }
  check(keys.length && !columns.some(c => /INVISIBLE/i.test(c.Extra)), 'VISIBLE_PRIMARY_KEY_REQUIRED');
  for (const k of keys) quote(k.Field);
  return { keys, names: columns.map(c => c.Field) };
}
async function change(db, step, meta, remaining) {
  const { op, table, target, inserts, prefix, values, filter, params, expected } = step;
  const primaryKey = meta.keys.map(k => k.Field);
  const before = [], after = [], identifiers = [];
  function keyFor(row, insertId) {
    return Object.fromEntries(meta.keys.map(({ Field, Extra }) => {
      let v = row[Field];
      if (insertId !== undefined && /auto_increment/i.test(Extra) && (v == null || String(v) === '0')) v = insertId;
      verify(typeof v === 'string' || Number.isSafeInteger(v), 'KEY_UNAVAILABLE');
      return [Field, v];
    }));
  }
  async function readback(key, wanted) {
    const bound = [], condition = predicate(key, bound);
    const rows = await db(`SELECT * FROM ${target} WHERE ${condition} LIMIT 2 FOR UPDATE`, bound);
    identifiers.push(redact(key));
    if (op === 'delete') return verify(!rows.length);
    verify(rows.length === 1 && Object.entries({ ...wanted, ...key }).every(([k,v]) => same(rows[0][k], v)));
    after.push(redact(rows[0]));
  }
  const validColumns = obj => check(Object.keys(obj).every(k => meta.names.includes(k)), 'UNKNOWN_COLUMN');
  if (inserts) {
    check(inserts.length <= remaining, 'ROW_LIMIT');
    if (step.identity) check(primaryKey.every(k=>Object.hasOwn(step.identity,k) && step.identity[k]!=null),'IDENTITY_REQUIRED');
    for (const { sql, params: args, row } of inserts) {
      validColumns(row);
      const result = await db(sql, args);
      verify(result.affectedRows === 1 && !result.warningStatus, 'AFFECTED_MISMATCH');
      await readback(keyFor(row, result.insertId), row);
    }
  } else {
    if (values) {
      validColumns(values);
      check(!primaryKey.some(k => Object.hasOwn(values, k)), 'PRIMARY_KEY_IMMUTABLE');
    }
    const rows = await db(`SELECT * FROM ${target} WHERE ${filter} LIMIT ${remaining + 1} FOR UPDATE`, params);
    check(rows.length <= remaining, 'ROW_LIMIT');
    for (const row of rows) {
      const key = keyFor(row), args = Object.values(values || {});
      // Only mutate keys actually locked and counted, never re-expand the original filter.
      const sql = assertWriteSql(`${prefix} WHERE ${predicate(key, args)} LIMIT 1`);
      const result = await db(sql, args);
      verify(result.affectedRows === 1 && !result.warningStatus, 'AFFECTED_MISMATCH');
      before.push(redact(row));
      await readback(key, values);
    }
  }
  const affectedRows = identifiers.length;
  verify(expected === undefined || affectedRows === expected, 'AFFECTED_MISMATCH');
  return { op, table, primaryKey, identifiers, before, after, affectedRows, verified: true };
}
function preview(plan) {
  return { maxAffected: plan.max, steps: plan.steps.map(s => ({ op: s.op, table: s.table, expected: s.expected,
    templates: s.inserts ? s.inserts.map(i => i.sql) : [`SELECT * FROM ${s.target} WHERE ${s.filter} FOR UPDATE`, `${s.prefix} WHERE <primary-key> LIMIT 1`] })) };
}
async function execute(plan, audit, connect) {
  audit.affectedRows = 0;
  if (audit.dry_run) return preview(plan);
  const deadline = performance.now() + plan.totalTimeout;
  let connection, closed = false;
  function close() {
    closed = true;
    // mysql2 destroy() calls stream.end(); a stalled peer can keep a half-closed socket alive.
    try { closeMysql(connection); } catch { audit.release_error = true; }
    connection = undefined;
  }
  async function bounded(phase, work) {
    const remaining = deadline - performance.now();
    const code = remaining <= plan.timeout ? 'TOTAL_TIMEOUT' : `${phase}_TIMEOUT`;
    const expired = () => new DataError(code, 'FAILED');
    if (closed || remaining <= 0) throw expired();
    let timer;
    try {
      return await Promise.race([work(), new Promise((_, reject) => {
        timer = setTimeout(() => reject(expired()), Math.min(remaining, plan.timeout));
      })]);
    } catch (e) {
      if (e.code === 'PROTOCOL_SEQUENCE_TIMEOUT' || e.code === 'ETIMEDOUT') e = expired();
      if (e instanceof DataError && e.message === code) close();
      throw e;
    } finally { clearTimeout(timer); }
  }
  const db = async (sql, params = []) => {
    const [result] = await bounded('SQL', () => params.length ? connection.execute({ sql, timeout: plan.timeout }, params)
      : connection.query({ sql, timeout: plan.timeout }));
    return result;
  };
  try {
    const options = mysqlOptions({ ...plan.node, dateStrings: true, supportBigNumbers: true,
      bigNumberStrings: true, jsonStrings: true },plan.timeout);
    await bounded('CONNECT', async () => {
      if (connect) {
        const client = await connect(options);
        if (closed) client.destroy(); else connection = client;
      } else {
        // Retain the socket handle even if the handshake never completes.
        connection = mysqlClient(options);
        await connection.connect();
      }
    });
    if (!plan.steps) {
      await db('START TRANSACTION READ ONLY');
      const result = publicResult(plan, await db(plan.sql, plan.params));
      await bounded('ROLLBACK', () => connection.rollback());
      audit.rowCount = result.rowCount;
      return result;
    }
    await requireVisibility(db);
    await bounded('BEGIN', () => connection.beginTransaction());
    audit.transaction = 'ACTIVE';
    const results = [], tables = new Map();
    let total = 0;
    for (const step of plan.steps) {
      if (!tables.has(step.table)) tables.set(step.table, await metadata(db, step.target, step.table, plan.node.database, plan.uniqueIndexes?.get(step.table)));
      const result = await change(db, step, tables.get(step.table), plan.max - total);
      results.push(result);
      total += result.affectedRows;
    }
    await bounded('COMMIT', () => {
      audit.transaction = 'COMMIT_UNKNOWN';
      audit.affectedRows = null;
      audit.retryable = false;
      return connection.commit();
    });
    audit.transaction = 'COMMITTED';
    audit.affectedRows = total;
    return { steps: results };
  } catch (error) {
    if (audit.transaction === 'ACTIVE') {
      try {
        if (closed) throw error;
        await bounded('ROLLBACK', () => connection.rollback());
        audit.transaction = 'ROLLED_BACK';
      } catch (rollback) {
        audit.transaction = 'ROLLBACK_UNKNOWN';
        audit.retryable = false;
        audit.affectedRows = null;
        audit.rollback_error = rollback instanceof DataError ? rollback.message : 'ROLLBACK_FAILED';
      }
    }
    throw error;
  } finally { close(); }
}
module.exports = { execute, requireVisibility, metadata };
