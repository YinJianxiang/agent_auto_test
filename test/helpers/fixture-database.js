'use strict';
const { DatabaseSync } = require('node:sqlite');

// Real transactional SQL for lifecycle tests. Only MySQL metadata/connection
// plumbing is adapted; INSERT/SELECT/DELETE/FK/UNIQUE execute in SQLite.
function fixtureDatabase() {
  const db = new DatabaseSync(':memory:');
  db.exec(`PRAGMA foreign_keys=ON;
    CREATE TABLE customers(id TEXT PRIMARY KEY, name TEXT, fixture_lease TEXT);
    CREATE TABLE orders(id TEXT PRIMARY KEY, customer_id TEXT REFERENCES customers(id), amount NUMERIC, fixture_lease TEXT);
    INSERT INTO customers VALUES ('existing', 'untouched', 'business');`);
  const connect = async () => ({
    sqliteDatabase: db,
    query: async (sql, params = []) => {
      if (sql === 'SELECT DATABASE() AS current_database') return [[{ current_database: 'fixture_test' }]];
      if (sql.includes('information_schema.TABLES')) return [[{ engine: 'InnoDB' }]];
      if (sql.includes('information_schema.COLUMNS')) return [[{ data_type: 'varchar', max_length: 100 }]];
      const statement = db.prepare(sql);
      const values = params.map((v) => typeof v === 'boolean' ? Number(v) : v);
      if (/^\s*SELECT/i.test(sql)) return [statement.all(...values)];
      const result = statement.run(...values);
      return [{ affectedRows: Number(result.changes), insertId: Number(result.lastInsertRowid) }];
    },
    beginTransaction: async () => db.exec('BEGIN'),
    commit: async () => db.exec('COMMIT'),
    rollback: async () => { if (db.isTransaction) db.exec('ROLLBACK'); },
    end: async () => {},
  });
  return { db, connect };
}

function fixtureConfig() {
  return {
    task: { test_task_id: 'fixture-contract', execution_policy: { allowed: ['test-data-create', 'direct-db-write', 'db-read'], forbidden: [] },
      data_fixtures: [
        { id: 'buyer', table: 'customer', rows: [{ id: '${FIXTURE:row}', name: 'test buyer' }] },
        { id: 'purchase', table: 'order', rows: [{ id: '${FIXTURE:row}', customer_id: '${FIXTURE:fixtures.buyer.rows.0.id}', amount: 12.5 }],
          checks: [{ sql: 'SELECT id FROM orders WHERE fixture_lease = ?', params: ['${FIXTURE:lease}'], rowCount: 1 }] },
      ] },
    environment: { database_mode: 'read-write', database: { driver: 'sqlite-memory-test', host: 'localhost', port: 3306, user: 'fixture', password: '', database: 'fixture_test' },
      fixture_policy: { enabled: true, environment: 'test', target: { host: 'localhost', port: 3306, database: 'fixture_test' }, tables: {
        customer: { name: 'customers', lease_column: 'fixture_lease' }, order: { name: 'orders', lease_column: 'fixture_lease' },
      } } },
  };
}
module.exports = { fixtureDatabase, fixtureConfig };
