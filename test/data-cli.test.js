'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const net = require('node:net');
const { run } = require('../tools/data-cli');
const { targets } = require('../tools/data/config');

function project(t, content) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'data-health-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  if (content != null) fs.writeFileSync(path.join(dir, '.env'), content);
  return dir;
}

test('no external configuration fallback or mixed mysql profiles', async t => {
  assert.equal((await run(['health'], project(t))).error, 'PROJECT_ENV_MISSING');
  const root = project(t, 'TEST_DB_HOST=example.invalid\nDB_USER=other\nDB_NAME=other');
  const result = await run(['health'], root);
  assert.deepEqual(result.checks.map(x => x.missing), [['TEST_DB_USER', 'TEST_DB_NAME'], ['REDIS_SERVERS']]);
  assert.equal(targets('mysql', { TEST_DATABASE_URL: 'mysql://u:p%23@localhost/test' }).nodes[0].password, 'p#');
});

test('Redis servers/pass and legacy settings resolve to the same connection', () => {
  const servers = 'localhost:6379,localhost:6380';
  const current = { REDIS_SERVERS: servers, REDIS_PASS: 'p#1' };
  const legacy = { REDIS_NODES: servers, REDIS_PASSWORD: 'p#1' };
  assert.deepEqual(targets('redis', current), targets('redis', legacy));
  assert.equal(targets('redis', current).nodes[1].password, 'p#1');
  assert.throws(() => targets('redis', { ...current, REDIS_NODES: 'other:6379' }));
});

test('reject writes, overrides and non-test environments without logging secrets', async t => {
  const root = project(t, 'DATA_ENVIRONMENT=production');
  for (const args of [['redis', 'set', 'secret'], ['health', '--config=secret'], ['health']]) {
    const result = await run(args, root);
    assert.equal(result.status, 'DENIED');
    assert.doesNotMatch(fs.readFileSync(path.join(root, result.evidence), 'utf8'), /secret/);
  }
});

test('Redis protocol checks each node once and masks server errors', async t => {
  const messages = [];
  const endpoints = [];
  for (const response of ['+PONG\r\n', '-NOPERM private-value\r\n', '']) {
    const server = net.createServer(socket => {
      socket.on('error', () => {});
      socket.on('data', bytes => { messages.push(bytes.toString()); socket.write(response); });
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    t.after(() => server.close());
    endpoints.push('127.0.0.1:' + server.address().port);
  }
  const root = project(t, 'DATA_TIMEOUT_MS=1000\nREDIS_SERVERS=' + endpoints.join(','));
  const r = await run(['health', 'redis'], root);
  assert.deepEqual(r.checks[0].nodes.map(n => n.error || n.status), ['READY', 'ACCESS_DENIED', 'TIMEOUT']);
  assert.equal(r.status, 'FAILED');
  assert.deepEqual(messages, Array(3).fill('*1\r\n$4\r\nping\r\n'));
  const audit = fs.readFileSync(path.join(root, r.evidence), 'utf8');
  assert.doesNotMatch(audit, /private-value|127\.0\.0\.1/);
  assert.deepEqual(JSON.parse(audit), r);
});
