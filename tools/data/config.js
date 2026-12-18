'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { parseEnv } = require('node:util');

function load(root) {
  const file = path.join(root, '.env');
  if (fs.lstatSync(file).isSymbolicLink()) throw Error('LINKED_CONFIG');
  const env = parseEnv(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
  const timeout = Number(env.DATA_TIMEOUT_MS || 5000);
  if (!Number.isInteger(timeout) || timeout < 100 || timeout > 30000) throw Error('INVALID_TIMEOUT');
  if (env.DATA_ENVIRONMENT && env.DATA_ENVIRONMENT !== 'market-admin-test') throw Error('ENVIRONMENT_DENIED');
  return { env, timeout };
}

function port(value) {
  if (!/^\d+$/.test(value) || +value < 1 || +value > 65535) throw Error('INVALID_PORT');
  return +value;
}

function targets(provider, env) {
  if (provider === 'mysql') {
    if (env.TEST_DATABASE_URL) {
      const u = new URL(env.TEST_DATABASE_URL);
      if (u.protocol !== 'mysql:' || !u.hostname || !u.username || !/^\/[^/]+$/.test(u.pathname)
          || u.search || u.hash) throw Error('INVALID_MYSQL_URL');
      return { nodes: [{ host: u.hostname.replace(/[\[\]]/g, ''), port: port(u.port || '3306'),
        user: decodeURIComponent(u.username), password: decodeURIComponent(u.password),
        database: decodeURIComponent(u.pathname.slice(1)) }] };
    }
    const prefix = ['HOST', 'USER', 'NAME', 'PASSWORD'].some(k => env['TEST_DB_' + k]) ? 'TEST_DB_' : 'DB_';
    const get = k => env[prefix + k];
    const missing = ['HOST', 'USER', 'NAME'].filter(k => !get(k)).map(k => prefix + k);
    if (missing.length) return { missing };
    return { nodes: [{ host: get('HOST'), port: port(get('PORT') || '3306'),
      user: get('USER'), database: get('NAME'), password: get('PASSWORD') || '' }] };
  }
  const servers = env.REDIS_SERVERS || env.REDIS_NODES;
  if (!servers) return { missing: ['REDIS_SERVERS'] };
  const split = text => text.split(/[,|]/).map(s => s.trim());
  if (env.REDIS_SERVERS && env.REDIS_NODES && split(env.REDIS_SERVERS).join(',') !== split(env.REDIS_NODES).join(','))
    throw Error('CONFLICTING_REDIS_SERVERS');
  if (!['true', 'false'].includes(env.REDIS_TLS || 'false')) throw Error('INVALID_TLS');
  const list = split(servers);
  if (list.length > 32) throw Error('TOO_MANY_NODES');
  return { nodes: list.map(entry => {
    const match = /^([a-zA-Z0-9._-]+|\[[a-fA-F0-9:]+\]):(\d+)$/.exec(entry.trim());
    if (!match) throw Error('INVALID_NODE');
    return { host: match[1].replace(/[\[\]]/g, ''), port: port(match[2]),
      username: env.REDIS_USERNAME || undefined,
      password: (env.REDIS_SERVERS ? env.REDIS_PASS : env.REDIS_PASSWORD) || undefined,
      tls: env.REDIS_TLS === 'true' ? {} : undefined };
  }) };
}
module.exports = { load, targets };
