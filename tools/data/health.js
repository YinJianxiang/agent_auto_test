'use strict';
const { targets } = require('./config');
const {mysqlOptions,mysqlClient,closeMysql,redisOptions,redisClient}=require('./clients');

async function probe(provider, node, timeout, index) {
  const started = Date.now();
  const result = { node: index + 1, status: 'FAILED' };
  let close, timer;
  try {
    let check;
    if (provider === 'mysql') {
      const client = mysqlClient(mysqlOptions(node,timeout));
      close = () => closeMysql(client);
      check = client.query('SELECT 1 AS available').then(([rows]) => rows[0]?.available === 1);
    } else {
      const client = redisClient(redisOptions(node,timeout));
      close = () => client.disconnect();
      let failure;
      client.on('error', e => { failure = e; });
      check = client.connect().then(() => client.ping()).then(reply => reply === 'PONG')
        .catch(e => { throw failure || e; });
    }
    const ok = await Promise.race([check, new Promise((_, reject) => {
      timer = setTimeout(() => reject(Error('TIMEOUT')), timeout);
    })]);
    if (ok) result.status = 'READY';
    else result.error = 'UNEXPECTED_RESPONSE';
  } catch (e) {
    if (/WRONGPASS|NOAUTH|NOPERM|ER_ACCESS_DENIED|ER_DBACCESS_DENIED|AUTH failed/i.test(e.code + ' ' + e.message))
      result.error = 'ACCESS_DENIED';
    else if (/TIMEOUT|ETIMEDOUT/i.test(e.code + ' ' + e.message)) result.error = 'TIMEOUT';
    else result.error = ['ECONNREFUSED', 'ENOTFOUND', 'ER_BAD_DB_ERROR', 'MODULE_NOT_FOUND'].includes(e.code)
      ? e.code : 'CONNECTION_FAILED';
  } finally {
    clearTimeout(timer);
    close?.();
  }
  return { ...result, elapsed_ms: Date.now() - started };
}

async function health(provider, config) {
  let target;
  try { target = targets(provider, config.env); }
  catch { return { provider, status: 'INVALID_CONFIG' }; }
  if (target.missing) return { provider, status: 'MISSING_CONFIG', missing: target.missing };
  const nodes = await Promise.all(target.nodes.map((node, i) => probe(provider, node, config.timeout, i)));
  return { provider, status: nodes.every(n => n.status === 'READY') ? 'READY' : 'FAILED', nodes };
}
module.exports = { health };
