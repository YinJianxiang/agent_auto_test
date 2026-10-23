'use strict';

const mysql = require('mysql2/promise');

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
  if (/\/\*!/.test(text)) throw new Error('DB_QUERY_READ_ONLY_VIOLATION: executable comments are forbidden');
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

function requiredEnv(name) {
  const value = process.env[name];
  if (value === undefined || value === '') throw new Error(`DATABASE_ENV_VALUE_NOT_FOUND: ${name}`);
  return value;
}

function configValue(config, key, fallbackEnv) {
  const envKey = config[`${key}FromEnv`];
  if (envKey) return requiredEnv(envKey);
  if (config[key] !== undefined && config[key] !== '') return config[key];
  return fallbackEnv && process.env[fallbackEnv] !== undefined ? process.env[fallbackEnv] : undefined;
}

function mysqlConnectionOptions(environment = {}) {
  const config = environment.database || {};
  const driver = String(config.driver || 'mysql').toLowerCase();
  if (driver !== 'mysql') throw new Error(`UNSUPPORTED_DATABASE_DRIVER: ${driver}`);
  const urlEnv = config.urlFromEnv;
  const url = urlEnv ? requiredEnv(urlEnv) : (config.url || process.env.DATABASE_URL);
  if (url) return url;
  const host = configValue(config, 'host', 'DB_HOST');
  const user = configValue(config, 'user', 'DB_USER');
  const database = configValue(config, 'database', 'DB_NAME');
  if (!host || !user || !database) {
    throw new Error('DATABASE_CONFIG_REQUIRED: configure environment.database or DB_HOST/DB_USER/DB_NAME');
  }
  const password = configValue(config, 'password', 'DB_PASSWORD') || '';
  const port = Number(configValue(config, 'port', 'DB_PORT') || 3306);
  return {
    host,
    port,
    user,
    password,
    database,
    charset: config.charset || 'utf8mb4',
    connectTimeout: Number(config.connectTimeout || 10000),
    multipleStatements: false,
    namedPlaceholders: false,
    dateStrings: config.dateStrings === true,
    ssl: config.ssl,
  };
}

async function executeWrite({ environment, sql, params = [], timeout = 30000, allowFullTable = false }) {
  assertWriteSql(sql, { allowFullTable });
  if (!Array.isArray(params)) throw new Error('DB_WRITE_PARAMS_MUST_BE_ARRAY');
  const connection = await mysql.createConnection(mysqlConnectionOptions(environment));
  try {
    const [result] = await connection.query({ sql, timeout: Number(timeout) }, params);
    if (!result || typeof result !== 'object' || Array.isArray(result)) throw new Error('DB_WRITE_UNEXPECTED_RESULT');
    return {
      affectedRows: Number(result.affectedRows || 0),
      changedRows: Number(result.changedRows || 0),
      insertId: result.insertId ?? null,
      warningStatus: Number(result.warningStatus || 0),
    };
  } finally {
    await connection.end();
  }
}

async function queryReadOnly({ environment, sql, params = [], timeout = 30000 }) {
  assertReadOnlySql(sql);
  if (!Array.isArray(params)) throw new Error('DB_QUERY_PARAMS_MUST_BE_ARRAY');
  const connection = await mysql.createConnection(mysqlConnectionOptions(environment));
  try {
    const [rows, fields] = await connection.query({ sql, timeout: Number(timeout), rowsAsArray: false }, params);
    if (!Array.isArray(rows)) throw new Error('DB_QUERY_UNEXPECTED_RESULT');
    return {
      rows,
      fields: (fields || []).map((field) => field.name),
      rowCount: rows.length,
    };
  } finally {
    await connection.end();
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
