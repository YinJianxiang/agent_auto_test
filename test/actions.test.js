'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { assertReadOnlySql, assertWriteSql } = require('../tools/database');
const {
  performAction,
  actionCapabilities,
  actionValidationIssues,
  resolveTemplates,
} = require('../tools/playwright-runner');

test('database guards separate read queries from explicitly authorized DML writes', () => {
  assert.equal(assertReadOnlySql('SELECT id FROM accounts WHERE id = ?'), 'SELECT id FROM accounts WHERE id = ?');
  assert.equal(assertReadOnlySql('WITH recent AS (SELECT id FROM accounts) SELECT * FROM recent'), 'WITH recent AS (SELECT id FROM accounts) SELECT * FROM recent');
  assert.equal(assertReadOnlySql('SHOW TABLES'), 'SHOW TABLES');
  assert.throws(() => assertReadOnlySql('UPDATE accounts SET name = ? WHERE id = ?'), /DB_QUERY_READ_ONLY_VIOLATION/);
  assert.throws(() => assertReadOnlySql('SELECT * FROM accounts; DELETE FROM accounts'), /multiple statements/);
  assert.throws(() => assertReadOnlySql("SELECT * FROM accounts INTO OUTFILE '/tmp/a'"), /OUTFILE|INTO/);
  assert.throws(() => assertReadOnlySql('/*!50000 DELETE FROM accounts */ SELECT 1'), /executable comments/);

  assert.equal(assertWriteSql('INSERT INTO accounts(name) VALUES (?)'), 'INSERT INTO accounts(name) VALUES (?)');
  assert.equal(assertWriteSql('UPDATE accounts SET name = ? WHERE id = ?'), 'UPDATE accounts SET name = ? WHERE id = ?');
  assert.equal(assertWriteSql('DELETE FROM accounts WHERE id = ?'), 'DELETE FROM accounts WHERE id = ?');
  assert.throws(() => assertWriteSql('DELETE FROM accounts'), /DB_WRITE_FULL_TABLE_FORBIDDEN/);
  assert.equal(assertWriteSql('DELETE FROM accounts', { allowFullTable: true }), 'DELETE FROM accounts');
  assert.throws(() => assertWriteSql('DROP TABLE accounts'), /DB_WRITE_STATEMENT_FORBIDDEN/);
  assert.throws(() => assertWriteSql('UPDATE accounts SET name = ?; DELETE FROM accounts'), /multiple statements/);
});

test('action capability model distinguishes reads, writes, mocks, and database access', () => {
  assert.deepEqual(actionCapabilities([{ action: 'api-request', method: 'GET', url: '/health' }]), []);
  assert.deepEqual(actionCapabilities([{ action: 'api-request', method: 'POST', url: '/orders' }]), ['api-write']);
  assert.deepEqual(actionCapabilities([{ action: 'mock-response', url: '**/api/user' }]), ['frontend-mock']);
  assert.deepEqual(actionCapabilities([{ action: 'db-query', sql: 'SELECT 1' }]), ['db-read']);
  assert.deepEqual(actionCapabilities([{ action: 'db-execute', sql: 'DELETE FROM t WHERE id = ?' }]), ['direct-db-write']);
  assert.deepEqual(actionValidationIssues([{ action: 'db-execute', sql: 'DELETE FROM t WHERE id = ?' }]), []);
  assert.match(actionValidationIssues([{ action: 'db-write' }]).join(' '), /db-write.sql is required/);
});

test('api-request executes through browser context, asserts response, and saves result', async () => {
  let captured;
  const context = {
    values: {},
    browserContext: {
      request: {
        fetch: async (url, options) => {
          captured = { url, options };
          return {
            status: () => 201,
            ok: () => true,
            headers: () => ({ 'content-type': 'application/json', 'x-request-id': 'req-1' }),
            text: async () => JSON.stringify({ id: 42, state: 'created', extra: true }),
          };
        },
      },
    },
  };
  const summary = await performAction({}, {
    action: 'api-request',
    method: 'POST',
    url: '/api/orders',
    json: { name: 'demo' },
    expect: {
      status: 201,
      json: { id: 42, state: 'created' },
      headers: { 'x-request-id': 'req-1' },
    },
    saveAs: 'createdOrder',
  }, context);
  assert.equal(captured.url, '/api/orders');
  assert.equal(captured.options.method, 'POST');
  assert.deepEqual(captured.options.data, { name: 'demo' });
  assert.equal(context.values.createdOrder.json.id, 42);
  assert.deepEqual(summary, { type: 'api-request', method: 'POST', status: 201, saved_as: 'createdOrder' });
});

test('mock-response registers a route and fulfills matching requests', async () => {
  let pattern;
  let handler;
  let routeOptions;
  const page = {
    route: async (registeredPattern, registeredHandler, options) => {
      pattern = registeredPattern;
      handler = registeredHandler;
      routeOptions = options;
    },
  };
  const context = { values: {} };
  await performAction(page, {
    action: 'mock-response',
    url: '**/api/profile',
    method: 'GET',
    status: 200,
    json: { name: 'Mock User' },
    times: 1,
  }, context);
  let fulfilled;
  await handler({
    request: () => ({ method: () => 'GET' }),
    fulfill: async (value) => { fulfilled = value; },
    continue: async () => assert.fail('matching method should not continue'),
  });
  assert.equal(pattern, '**/api/profile');
  assert.deepEqual(routeOptions, { times: 1 });
  assert.equal(fulfilled.status, 200);
  assert.equal(fulfilled.headers['content-type'], 'application/json; charset=utf-8');
  assert.deepEqual(JSON.parse(fulfilled.body), { name: 'Mock User' });
});

test('db-query delegates to read-only adapter, asserts rows, and exposes saved results', async () => {
  let received;
  const context = {
    environment: { database: { driver: 'mysql' } },
    values: {},
    databaseQuery: async (input) => {
      received = input;
      return { rows: [{ total: 2, state: 'ready' }], fields: ['total', 'state'], rowCount: 1 };
    },
  };
  const summary = await performAction({}, {
    action: 'db-query',
    sql: 'SELECT COUNT(*) AS total, ? AS state',
    params: ['ready'],
    expect: { rowCount: 1, firstRow: { total: 2 }, scalar: 2 },
    saveAs: 'accountCount',
  }, context);
  assert.equal(received.sql, 'SELECT COUNT(*) AS total, ? AS state');
  assert.deepEqual(received.params, ['ready']);
  assert.equal(context.values.accountCount.rows[0].state, 'ready');
  assert.deepEqual(summary, { type: 'db-query', row_count: 1, saved_as: 'accountCount' });
});

test('db-write executes in read-write mode, asserts affected rows, and saves metadata', async () => {
  let received;
  const context = {
    environment: { database_mode: 'read-write', database: { driver: 'mysql' } },
    values: {},
    databaseWrite: async (input) => {
      received = input;
      return { affectedRows: 1, changedRows: 1, insertId: 42, warningStatus: 0 };
    },
  };
  const summary = await performAction({}, {
    action: 'db-write',
    sql: 'UPDATE accounts SET name = ? WHERE id = ?',
    params: ['renamed', 42],
    expect: { affectedRows: 1, insertId: 42 },
    saveAs: 'updatedAccount',
  }, context);
  assert.equal(received.sql, 'UPDATE accounts SET name = ? WHERE id = ?');
  assert.deepEqual(received.params, ['renamed', 42]);
  assert.equal(context.values.updatedAccount.affectedRows, 1);
  assert.deepEqual(summary, { type: 'db-write', affected_rows: 1, insert_id: 42, saved_as: 'updatedAccount' });
});

test('db-write is rejected when the environment remains read-only', async () => {
  await assert.rejects(
    () => performAction({}, {
      action: 'db-write',
      sql: 'UPDATE accounts SET name = ? WHERE id = ?',
      params: ['renamed', 42],
    }, { environment: { database_mode: 'read-only' }, values: {} }),
    /DATABASE_WRITE_REQUIRES_READ_WRITE_MODE/,
  );
});

test('result and environment templates can feed later actions', () => {
  const previous = process.env.ACTION_TEST_TOKEN;
  process.env.ACTION_TEST_TOKEN = 'secret-value';
  try {
    const value = resolveTemplates({
      token: '${ENV:ACTION_TEST_TOKEN}',
      id: '${RESULT:created.json.id}',
      path: '/orders/${RESULT:created.json.id}',
    }, { created: { json: { id: 42 } } });
    assert.deepEqual(value, { token: 'secret-value', id: 42, path: '/orders/42' });
  } finally {
    if (previous === undefined) delete process.env.ACTION_TEST_TOKEN;
    else process.env.ACTION_TEST_TOKEN = previous;
  }
});
