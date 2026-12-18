'use strict';
// Explicit online acceptance only. Never discovered by the offline *.test.js suite.
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { load, targets } = require('../tools/data/config');

// Cleanup after interrupted cases must not delete a replacement key. Only a
// single-key, matching probe with its private marker can be removed.
async function cleanup(client,{key,kind,marker}) {
  await client.watch(key);
  try {
    if (await client.type(key)!==kind) return;
    let owned=false;
    if(kind==='string') owned=[marker,marker+':xx'].includes(await client.get(key));
    if(kind==='hash') owned=await client.hlen(key)===1 && await client.hget(key,'field')===marker;
    if(kind==='set') owned=await client.scard(key)===1 && await client.sismember(key,marker)===1;
    if(kind==='list') {
      const list=await client.lrange(key,0,2);
      owned=list[0]===marker && (list.length===1 || list.length===2 && list[1]===marker+':tail');
    }
    if(kind==='zset') owned=await client.zcard(key)===1 && await client.zscore(key,marker)==='7';
    if(owned) await client.multi().del(key).exec();
  } finally { await client.unwatch(); }
}

async function main() {
  assert.ok(process.argv.length === 3 && process.argv[2] === '--isolated');
  const {redisClient,redisOptions}=require('../tools/data/clients');
  const { plan } = require('../tools/data/redis-plan');
  const { execute } = require('../tools/data/redis');
  const { route } = require('../tools/data/redis-business');
  const root = path.resolve(__dirname, '..');
  const config = load(root);
  assert.equal(config.env.DATA_ENVIRONMENT, 'market-admin-test');
  const { nodes } = targets('redis', config.env);
  assert.ok(nodes?.length);
  const id = randomUUID(), prefix = `agent-auto-test:probe:${id}:`, ttlMs = 60000;
  const { timeout } = config;
  const env = { ...config.env, DATA_REDIS_WRITE: 'true', DATA_REDIS_WRITE_DBS: '0',
    DATA_REDIS_WRITE_NODES: nodes.map((_, i) => i + 1).join(','), DATA_REDIS_WRITE_PREFIXES: prefix };
  const dir = path.join(root, '.test-workbench', 'data', 'audit');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${id}.redis-isolated.jsonl`);
  function log(event) {
    const line = JSON.stringify({ time: new Date().toISOString(), run_id: id, retryable: false, ...event });
    fs.appendFileSync(file, line + '\n', { mode: 0o600, flush: true });
    console.log(line);
  }
  const clients = [], probes = [];
  async function locations(key) {
    return Promise.all(clients.map(client => client.exists(key)));
  }
  async function probe(kind, node, key = prefix + kind) {
    assert.ok(key.startsWith(prefix) && !probes.some(p => p.key === key));
    const index = node === 'auto' ? route(key, nodes) : node;
    assert.ok(Number.isInteger(index) && index >= 1 && index <= nodes.length);
    const client = clients[index - 1], marker = `probe:${randomUUID()}`;
    const record = { key, kind, marker, deleteIssued: false };
    const input = { node, db: 0, key };
    async function call(action, fields = {}) {
      const audit = { operation_id: randomUUID(), retryable: false };
      const event = { operation_id: audit.operation_id, action, kind, node: index, auto: node === 'auto' };
      log({ ...event, status: 'INTENT' });
      const prepared = plan(action, { ...input, ...fields }, { env, timeout }, audit);
      assert.equal(prepared.items.length, 1);
      assert.equal(prepared.items[0].node, index);
      assert.equal(prepared.items[0].key, key);
      if (action === 'del') record.deleteIssued = true;
      const { items } = await execute(prepared, audit);
      assert.equal(items.length, 1);
      if (items[0].status !== 'SUCCEEDED') {
        log({ ...event, status: 'FAILED', error:items[0].error, outcome:items[0].outcome, unknown: items[0].outcome === 'UNKNOWN' || items[0].error === 'WRITE_UNKNOWN' });
        throw Error('PROBE_FAILED');
      }
      log({ ...event, status: 'SUCCEEDED' });
      return items[0].value;
    }
    async function checkTTL(max) {
      const remaining = await client.pttl(key);
      assert.ok(remaining > 0 && remaining <= max);
    }
    const first = {
      string: ['set', { value: marker, mode: 'NX', ttlMs }],
      hash: ['hset', { field: 'field', value: marker, createOnly: true, ttlMs }],
      set: ['sadd', { member: marker, createOnly: true, ttlMs }],
      list: ['lpush', { value: marker, createOnly: true, ttlMs }],
      zset: ['zadd', { member: marker, score: 7, createOnly: true, ttlMs }]
    };
    assert.ok((await locations(key)).every(x => x === 0));
    probes.push(record);
    await call(...first[kind]);
    assert.deepEqual(await locations(key), clients.map((_, i) => Number(i + 1 === index)));
    await checkTTL(ttlMs);
    if (kind === 'string') {
      assert.equal(await client.get(key), marker);
      assert.equal(await call('get'), marker);
      const priorTTL=await client.pttl(key);
      await call('set', { mode: 'XX', value: marker + ':xx', keepTTL:true });
      await checkTTL(priorTTL);
      assert.equal(await client.get(key), marker + ':xx');
      await checkTTL(ttlMs);
      await call('expire', { ttlMs: 30000 });
      const remaining = Number(await call('pttl'));
      assert.ok(remaining > 0 && remaining <= 30000);
      await checkTTL(30000);
      if (node==='auto') {
        await call('del');
      } else {
        await call('expire',{ttlMs:500});
        await new Promise(resolve=>setTimeout(resolve,650));
        assert.equal(await client.pttl(key),-2);
        log({kind,node:index,status:'NATURAL_EXPIRY_VERIFIED'});
      }
    } else if (kind === 'hash') {
      assert.equal(await client.hget(key, 'field'), marker);
      assert.equal(await call('hget', { field: 'field' }), marker);
      await call('hdel', { field: 'field' });
    } else if (kind === 'set') {
      assert.deepEqual(await client.smembers(key), [marker]);
      assert.deepEqual(await call('smembers'), [marker]);
      await call('srem', { member: marker });
    } else if (kind === 'list') {
      assert.deepEqual(await client.lrange(key, 0, -1), [marker]);
      const tail = marker + ':tail';
      await call('rpush', { value: tail, ttlMs });
      await checkTTL(ttlMs);
      assert.deepEqual(await client.lrange(key, 0, -1), [marker, tail]);
      assert.deepEqual(await call('lrange'), [marker, tail]);
      await call('lrem', { value: tail, count: 1 });
      assert.deepEqual(await client.lrange(key, 0, -1), [marker]);
      await call('del');
    } else {
      assert.deepEqual(await client.zrange(key, 0, -1, 'WITHSCORES'), [marker, '7']);
      const entries = await call('zrange');
      assert.equal(entries.length, 1);
      assert.equal(entries[0].member, marker);
      assert.equal(Number(entries[0].score), 7);
      await call('zrem', { member: marker });
    }
    assert.ok((await locations(key)).every(x => x === 0));
    log({ kind, node: index, auto: node === 'auto', status: 'VERIFIED' });
  }
  try {
    log({ status: 'STARTED', nodes: nodes.length });
    for (const target of nodes) {
      const client = redisClient({ ...redisOptions(target,timeout), commandTimeout: timeout });
      client.on('error', () => {}); // Never emit server details; command failures propagate.
      clients.push(client);
      await client.connect();
    }
    for (const kind of ['string', 'hash', 'set', 'list', 'zset']) await probe(kind, 1);
    if (config.env.REDIS_SERVERS === nodes.map(n=>`${n.host}:${n.port}`).join('|')) {
      const selected = new Map();
      for(let n=0;n<4096 && selected.size<nodes.length;n++) {
        const key=prefix+'route:'+n;
        selected.set(route(key,nodes),key);
      }
      assert.equal(selected.size,nodes.length);
      for (const key of selected.values()) await probe('string','auto',key);
    } else log({ auto:true, status:'ROUTE_UNAVAILABLE' });
  } finally {
    let failures = 0;
    try {
      for (const p of probes) for (const client of clients) {
        try {
          // Never repeat a submitted DEL, including when its reply was lost.
          if (await client.exists(p.key) && !p.deleteIssued) {
            await cleanup(client,p);
          }
          if (await client.exists(p.key)) failures++;
        } catch { failures++; }
      }
    } finally { for (const client of clients) client.disconnect(); }
    log({ status: failures ? 'CLEANUP_UNVERIFIED' : 'CLEANUP_VERIFIED', probes: probes.length, failures });
    assert.equal(failures, 0);
  }
  log({ status: 'SUCCEEDED' });
}
if (require.main === module) main().catch(() => {
  console.error(JSON.stringify({ status: 'FAILED', retryable: false, error: 'ISOLATED_CHECK_FAILED' }));
  process.exitCode = 1;
});
