'use strict';

const root = require('node:path').resolve(__dirname, '..');
const project = require('./data/config');

const READ_ONLY_STARTERS = new Set(['SELECT', 'SHOW', 'DESCRIBE', 'DESC', 'EXPLAIN', 'WITH']);
const WRITE_STARTERS = new Set(['INSERT', 'UPDATE', 'DELETE', 'REPLACE']);
const FORBIDDEN_TOKENS = new Set([
  'INSERT', 'UPDATE', 'DELETE', 'REPLACE', 'MERGE',
  'CREATE', 'ALTER', 'DROP', 'TRUNCATE', 'RENAME',
  'GRANT', 'REVOKE', 'CALL', 'DO', 'HANDLER',
  'LOAD', 'OUTFILE', 'DUMPFILE', 'INTO',
  'SET', 'USE', 'PREPARE', 'EXECUTE', 'DEALLOCATE',
  'LOCK', 'UNLOCK', 'START', 'COMMIT', 'ROLLBACK',
  'SAVEPOINT', 'RELEASE', 'XA', 'ANALYZE', 'OPTIMIZE',
  'REPAIR', 'INSTALL', 'UNINSTALL', 'SHUTDOWN', 'KILL',
]);

function maskSql(sql) {
  const text = String(sql || '');
  let out = '';
  let state = 'normal';
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    const next = text[i + 1];
    if (state === 'normal') {
      if (ch === "'") { state = 'single'; out += ' '; continue; }
      if (ch === '"') { state = 'double'; out += ' '; continue; }
      if (ch === '`') { state = 'backtick'; out += ' '; continue; }
      if (ch === '/' && next === '*') { state = 'block-comment'; out += '  '; i += 1; continue; }
      if (ch === '-' && next === '-') { state = 'line-comment'; out += '  '; i += 1; continue; }
      if (ch === '#') { state = 'line-comment'; out += ' '; continue; }
      out += ch;
      continue;
    }
    if (state === 'single') {
      if (ch === '\\') { out += '  '; i += 1; continue; }
      if (ch === "'" && next === "'") { out += '  '; i += 1; continue; }
      if (ch === "'") state = 'normal';
      out += ' ';
      continue;
    }
    if (state === 'double') {
      if (ch === '\\') { out += '  '; i += 1; continue; }
      if (ch === '"' && next === '"') { out += '  '; i += 1; continue; }
      if (ch === '"') state = 'normal';
      out += ' ';
      continue;
    }
    if (state === 'backtick') {
      if (ch === '`' && next === '`') { out += '  '; i += 1; continue; }
      if (ch === '`') state = 'normal';
      out += ' ';
      continue;
    }
    if (state === 'line-comment') {
      if (ch === '\n' || ch === '\r') { state = 'normal'; out += ch; } else out += ' ';
      continue;
    }
    if (state === 'block-comment') {
      if (ch === '*' && next === '/') { state = 'normal'; out += '  '; i += 1; } else out += ' ';
    }
  }
  if (state === 'single' || state === 'double' || state === 'backtick' || state === 'block-comment') {
    throw new Error('DB_QUERY_INVALID_SQL: unterminated literal or comment');
  }
  return out;
}

function assertReadOnlySql(sql) {
  const text = String(sql || '').trim();
  if (!text) throw new Error('DB_QUERY_SQL_REQUIRED');
  if (/\/\*(?:M)?!/i.test(text)) throw new Error('DB_QUERY_READ_ONLY_VIOLATION: executable comments are forbidden');
  const masked = maskSql(text).trim();
  const withoutTrailingSemicolon = masked.replace(/;\s*$/, '');
  if (withoutTrailingSemicolon.includes(';')) {
    throw new Error('DB_QUERY_READ_ONLY_VIOLATION: multiple statements are forbidden');
  }
  const tokens = withoutTrailingSemicolon.match(/[A-Za-z_]+/g)?.map((token) => token.toUpperCase()) || [];
  if (!READ_ONLY_STARTERS.has(tokens[0])) {
    throw new Error(`DB_QUERY_READ_ONLY_VIOLATION: ${tokens[0] || 'UNKNOWN'} is not a read-only statement`);
  }
  const forbidden = tokens.find((token) => FORBIDDEN_TOKENS.has(token));
  if (forbidden) throw new Error(`DB_QUERY_READ_ONLY_VIOLATION: ${forbidden} is forbidden`);
  if (tokens[0] === 'WITH' && !tokens.includes('SELECT')) {
    throw new Error('DB_QUERY_READ_ONLY_VIOLATION: WITH must end in SELECT');
  }
  for (let i = 0; i < tokens.length - 1; i += 1) {
    if (tokens[i] === 'FOR' && tokens[i + 1] === 'UPDATE') {
      throw new Error('DB_QUERY_READ_ONLY_VIOLATION: SELECT FOR UPDATE is forbidden');
    }
  }
  return text;
}

function assertWriteSql(sql, options = {}) {
  const text = String(sql || '').trim();
  if (!text) throw new Error('DB_WRITE_SQL_REQUIRED');
  if (/\/\*!/.test(text)) throw new Error('DB_WRITE_INVALID_SQL: executable comments are forbidden');
  const masked = maskSql(text).trim();
  const withoutTrailingSemicolon = masked.replace(/;\s*$/, '');
  if (withoutTrailingSemicolon.includes(';')) {
    throw new Error('DB_WRITE_INVALID_SQL: multiple statements are forbidden');
  }
  const tokens = withoutTrailingSemicolon.match(/[A-Za-z_]+/g)?.map((token) => token.toUpperCase()) || [];
  const starter = tokens[0];
  if (!WRITE_STARTERS.has(starter)) {
    throw new Error(`DB_WRITE_STATEMENT_FORBIDDEN: ${starter || 'UNKNOWN'} is not an allowed DML statement`);
  }
  if ((starter === 'UPDATE' || starter === 'DELETE') && !tokens.includes('WHERE') && options.allowFullTable !== true) {
    throw new Error(`DB_WRITE_FULL_TABLE_FORBIDDEN: ${starter} requires WHERE or allowFullTable: true`);
  }
  return text;
}

function mysqlConnectionOptions(environment = {}) {
  const config = environment.database || {};
  if (String(config.driver || 'mysql').toLowerCase() !== 'mysql') throw Error('UNSUPPORTED_DATABASE_DRIVER');
  const { env, timeout } = project.load(root);
  const node = project.targets('mysql', env).nodes?.[0];
  if (!node) throw Error('DATABASE_CONFIG_REQUIRED');
  for (const key of ['host','port','database','user','password']) {
    const ref = config[`${key}FromEnv`];
    if (ref !== undefined && (typeof ref !== 'string' || !Object.hasOwn(env,ref) || String(env[ref]) !== String(node[key]))) {
      throw Error('DATABASE_TARGET_MISMATCH');
    }
  }
  // Historical target hints are constraints only, never credential/connection sources.
  if (config.url || config.urlFromEnv || ['host','port','database'].some(k => config[k] != null && String(config[k]) !== String(node[k]))) {
    throw Error('DATABASE_TARGET_MISMATCH');
  }
  return { ...node, charset:'utf8mb4', connectTimeout:timeout, multipleStatements:false,
    namedPlaceholders:false, dateStrings:config.dateStrings === true };
}

// Parse a closed DML subset. No user SQL or interpolated values reach the write driver.
function structuredWrite(sql, params) {
  const text = assertWriteSql(sql).replace(/;$/, '');
  if (!Array.isArray(params)) throw Error('DB_WRITE_PARAMS_MUST_BE_ARRAY');
  const invalid = () => { throw Error('DB_WRITE_STRUCTURED_INPUT_REQUIRED'); };
  const tokens = text.match(/`[A-Za-z_][A-Za-z_0-9]*`|[A-Za-z_][A-Za-z_0-9]*|\S/g);
  let cursor = 0, bound = 0;
  const take = word => tokens[cursor]?.toUpperCase() === word && ++cursor;
  const need = word => take(word) || invalid();
  const name = () => {
    const token = tokens[cursor++];
    if (!token || !/^`?[A-Za-z_]\w*`?$/.test(token)) invalid();
    const key = token.replaceAll('`','');
    require('./data/mysql-plan').quote(key);
    return key;
  };
  const value = () => {
    need('?');
    const v = params[bound++];
    if (v !== null && !['string','boolean'].includes(typeof v) && !Number.isFinite(v)) invalid();
    return v;
  };
  const pairs = separator => {
    const result = Object.create(null);
    do {
      const key = name();
      if (Object.hasOwn(result,key)) invalid();
      need('='); result[key] = value();
    } while (take(separator));
    return { ...result };
  };
  const op = tokens[cursor++].toLowerCase();
  if (op === 'insert') need('INTO');
  else if (op === 'delete') need('FROM');
  else if (op !== 'update') invalid();
  const input = { table:name() };
  if (op === 'insert') {
    const columns = [];
    need('('); do { columns.push(name()); } while (take(',')); need(')'); need('VALUES');
    if (new Set(columns).size !== columns.length) invalid();
    input.rows = [];
    do {
      need('(');
      input.rows.push(Object.fromEntries(columns.map((key,i) => { if (i) need(','); return [key,value()]; })));
      need(')');
    } while (take(','));
  } else {
    if (op === 'update') { need('SET'); input.values = pairs(','); }
    need('WHERE'); input.where = pairs('AND');
  }
  if (cursor !== tokens.length || bound !== params.length) invalid();
  return { op, input };
}

async function executeWrite({ environment, sql, params = [], expected }) {
  if (environment?.database_mode !== 'read-write') throw Error('DATABASE_WRITE_REQUIRES_READ_WRITE_MODE');
  const { op, input } = structuredWrite(sql, params);
  mysqlConnectionOptions(environment);
  if (expected !== undefined) input.expected = expected;
  const result = await require('./data/session').operate('mysql',op,input,{purpose:'prepare'});
  if (result.status !== 'SUCCEEDED' || result.transaction !== 'COMMITTED') {
    const failure = Error(`DB_WRITE_FAILED: ${result.error || result.status} ${result.transaction || ''} ${result.operation_id}`);
    failure.retryable = false;
    throw failure;
  }
  const step = result.result.steps[0];
  const key = step.primaryKey?.length === 1 ? step.primaryKey[0] : null;
  const insertId = op === 'insert' && key && !Object.hasOwn(input.rows[0],key) ? step.identifiers[0]?.[key] : 0;
  return { affectedRows:result.affectedRows, changedRows:op === 'update' ? result.affectedRows : 0,
    insertId:insertId ?? null, warningStatus:0, operation_id:result.operation_id };
}

async function queryReadOnly({ environment, sql, params = [], timeout = 30000 }) {
  const text = assertReadOnlySql(sql);
  if (environment?.database_mode && !['read-only','read-write'].includes(environment.database_mode)) throw Error('DATABASE_QUERY_DISABLED');
  if (!Array.isArray(params)) throw Error('DB_QUERY_PARAMS_MUST_BE_ARRAY');
  const options = mysqlConnectionOptions(environment);
  const ms = Math.min(Number(timeout),options.connectTimeout);
  if (!Number.isSafeInteger(ms) || ms < 1) throw Error('INVALID_TIMEOUT');
  let connection;
  try {
    connection = await require('./data/clients').openMysql(options);
    await connection.query({ sql:'START TRANSACTION READ ONLY', timeout:ms });
    const [rows, fields] = await connection.execute({sql:text,timeout:ms,rowsAsArray:false},params);
    if (!Array.isArray(rows)) throw Error('DB_QUERY_UNEXPECTED_RESULT');
    return { rows, fields:(fields || []).map(field => field.name), rowCount:rows.length };
  } catch { throw Error('DB_QUERY_FAILED'); }
  finally {
    if (connection) {
      await connection.rollback().catch(() => {});
      await connection.end().catch(() => {});
    }
  }
}

module.exports = {
  assertReadOnlySql,
  assertWriteSql,
  maskSql,
  mysqlConnectionOptions,
  queryReadOnly,
  executeWrite,
};
