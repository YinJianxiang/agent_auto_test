'use strict';

// No command forwarding, even if a task also has direct-db-write permission.
const reads = new Map([
  ['mysql', new Set(['query'])],
  ['redis', new Set('get mget exists type ttl pttl hget hgetall hexists hlen smembers sismember scard lrange llen zrange zscore zcard'.split(' '))],
]);
const mysqlFields = ['table','columns','joins','where','groupBy','orderBy','limit','offset'];
const redisFields = ['node','db','key','keys','codec','field','member','offset','limit'];
const object = v => v && typeof v === 'object' && !Array.isArray(v);
const only = (v, keys) => object(v) && Object.keys(v).every(k => keys.includes(k));
const scalar = v => v === null || typeof v === 'string' || typeof v === 'boolean' || Number.isFinite(v);

function validCheck(provider, check) {
  if (!only(check,['path','equals','min','max']) || typeof check.path !== 'string') return false;
  const path = check.path.split('.');
  if (path.length > 16 || path.some(k => !k || ['constructor','prototype','__proto__'].includes(k))) return false;
  if (provider === 'mysql' ? !/^(rowCount|truncated|rows\.\d+\..+)$/.test(check.path)
    : !/^items\.\d+\.(value(?:\..+)?|truncated)$/.test(check.path)) return false;
  if (Object.hasOwn(check,'equals')) return Object.keys(check).length === 2 && scalar(check.equals)
    && check.equals !== '[REDACTED]' && !/\$\{(?:ENV|RESULT):/.test(check.equals);
  return (Number.isFinite(check.min) || Number.isFinite(check.max))
    && (!Object.hasOwn(check,'min') || Number.isFinite(check.min))
    && (!Object.hasOwn(check,'max') || Number.isFinite(check.max)) && !(check.min > check.max);
}

function valid(action) {
  if (!only(action,['action','provider','operation','actor','capability','secret']) || action.action !== 'assert-data'
    || !reads.get(action.provider)?.has(action.operation) || !only(action.secret,['input','expect'])) return false;
  const { input, expect } = action.secret;
  const mysql = action.provider === 'mysql';
  if (!only(input,mysql ? mysqlFields : redisFields)) return false;
  if (mysql ? !input.table : !input.node || (action.operation === 'mget' ? !Array.isArray(input.keys) || !input.keys.length : !input.key)) return false;
  return Array.isArray(expect) && expect.length > 0 && expect.length <= 50 && expect.every(c => validCheck(action.provider,c));
}

function accessIssue(task, run, environment) {
  for (const source of [task,run]) {
    if (source?.environment_ref !== 'market-admin-test') return 'DATA_ASSERT_ENVIRONMENT_DENIED';
    const policy = source.execution_policy;
    if (!Array.isArray(policy?.allowed) || !policy.allowed.includes('db-read') ||
      (policy.forbidden !== undefined && (!Array.isArray(policy.forbidden) || policy.forbidden.includes('db-read')))) return 'DATA_ASSERT_READ_DENIED';
  }
  if (environment?.market_admin_from_env !== true || process.env.PLAYWRIGHT_ENV_FILE) return 'DATA_ASSERT_ENVIRONMENT_DENIED';
  if (!['read-only','read-write'].includes(environment.database_mode)) return 'DATA_ASSERT_READ_DENIED';
}

function matches(result, check) {
  let actual = result;
  for (const key of check.path.split('.')) {
    if (actual === null || typeof actual !== 'object' || !Object.hasOwn(actual,key)) return false;
    actual = actual[key];
  }
  if (actual === '[REDACTED]') return false;
  if (Object.hasOwn(check,'equals')) return actual === check.equals;
  return Number.isFinite(actual) && !(actual < check.min || actual > check.max);
}

async function perform(action, context, resolveTemplates) {
  if (!valid(action)) throw Error('DATA_ASSERT_INVALID');
  const issue = accessIssue(context.task,context.run,context.environment);
  if (issue) throw Error(issue);
  const { provider, operation } = action;
  let reply, checks;
  try {
    const secret = resolveTemplates(action.secret,context.values);
    if (!valid({...action,secret})) throw Error();
    checks = secret.expect;
    const operate = context.dataOperate || require('./data/session').operate;
    reply = await operate(provider, operation, secret.input, {purpose:'verify'});
  } catch { throw Error('DATA_ASSERT_QUERY_FAILED'); }
  const result = reply?.result;
  if (reply?.status !== 'SUCCEEDED' || reply.dry_run || !result || (provider === 'redis'
    ? !Array.isArray(result.items) || !result.items.length || result.items.some(i => i?.status !== 'SUCCEEDED')
    : !Array.isArray(result.rows) || result.rowCount !== result.rows.length)) throw Error('DATA_ASSERT_QUERY_FAILED');
  if (!checks.every(c => matches(result,c))) throw Error('DATA_ASSERT_MISMATCH');
  // Only return safe metadata: no saveAs, response, expected value, paths, or server errors.
  return {type:'assert-data',provider,operation,checks:checks.length,verified:true,
    ...(typeof reply.operation_id === 'string' && /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(reply.operation_id)
      ? {operation_id:reply.operation_id} : {})};
}
module.exports = {valid,accessIssue,perform};
