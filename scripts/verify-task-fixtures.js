'use strict';

const assert = require('node:assert/strict');
const http = require('node:http');
const path = require('node:path');
const mysql = require('mysql2/promise');
const { fixtureDatabase, fixtureConfig } = require('../test/helpers/fixture-database');
const { ROOT, writeDocument, readDocument, sha256File } = require('../tools/common');
const { createTestTask } = require('../tools/test-task-state');
const { createRun } = require('../tools/run-state');
const { executeRun } = require('../tools/playwright-runner');

async function main() {
  const { db, connect } = fixtureDatabase();
  const stamp = `${Date.now()}`;
  const directory = path.join(ROOT, '.test-workbench', 'fixture-integration', stamp);
  const server = http.createServer((req, res) => {
    const customer = db.prepare("SELECT id FROM customers WHERE id != 'existing'").get();
    const order = db.prepare('SELECT amount FROM orders').get();
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(`<html><body><div id="customer-id">${customer?.id || 'missing'}</div><div id="amount">${order?.amount ?? 'missing'}</div></body></html>`);
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const previousEnv = process.env.PLAYWRIGHT_ENV_FILE;
  const previousConnect = mysql.createConnection;
  let connections = 0;
  mysql.createConnection = async (...args) => { connections++; return connect(...args); };
  const outcomes = [];
  try {
    const base = fixtureConfig();
    const environmentFile = path.join(directory, 'environment.json');
    writeDocument(environmentFile, { ...base.environment, baseURL: `http://127.0.0.1:${server.address().port}` });
    process.env.PLAYWRIGHT_ENV_FILE = environmentFile;
    for (const expectedOutcome of ['PASS', 'FAIL']) {
      const caseFile = path.join(directory, `cases-${expectedOutcome}.json`);
      writeDocument(caseFile, { cases: [{ case_id: 'fixture_case', title: 'Generic fixture integration', steps: ['Read seeded customer and order'], expected: 'Fixture rows visible during case',
        actions: [{ action: 'goto', url: '/' },
          { action: 'expect-text', selector: '#customer-id', text: '${RESULT:fixtures.buyer.rows.0.id}' },
          { action: 'expect-text', selector: '#amount', text: expectedOutcome === 'PASS' ? '12.5' : '999' }] }] });
      const created = createTestTask({ ...base.task, test_task_id: `FIXTURE-E2E-${stamp}-${expectedOutcome}`, schema_version: 1,
        title: 'Local framework fixtures', status: 'planned', case_source: { kind: 'file', ref: path.relative(ROOT, caseFile), revision: `sha256:${sha256File(caseFile)}` },
        selection: { mode: 'all' }, environment_ref: 'fixture-local', actors: { primary: { account_profile: 'anonymous' } }, data_refs: [] });
      const run = createRun({ taskFile: created.file });
      const before = connections;
      const dry = await executeRun({ runFile: run.file, dryRun: true });
      assert.equal(connections, before, 'dry run must not connect or create data');
      assert.equal(dry.fixture_plan.length, 2);
      const result = await executeRun({ runFile: run.file });
      assert.equal(result.results[0].outcome, expectedOutcome);
      assert.equal(result.data_fixtures.status, 'cleaned');
      assert.equal(readDocument(run.file).data_fixtures.status, 'cleaned');
      assert.equal(readDocument(result.data_fixtures.manifest).status, 'cleaned');
      assert.equal(db.prepare('SELECT count(*) AS n FROM orders').get().n, 0);
      assert.equal(db.prepare('SELECT name FROM customers').get().name, 'untouched');
      outcomes.push({ expected_case_outcome: expectedOutcome, result, validation: 'PASS' });
    }
    const report = { scope: 'Real TestTask/Run/Chromium; SQLite transactional SQL with MySQL metadata adapter, no external MySQL writes', outcomes };
    const file = path.join(directory, 'report.json');
    writeDocument(file, report);
    console.log(JSON.stringify({ report: file, validation: 'PASS', scenarios: outcomes.length, dry_run_writes: 0, retained_business_rows: 1 }, null, 2));
  } finally {
    mysql.createConnection = previousConnect;
    if (previousEnv === undefined) delete process.env.PLAYWRIGHT_ENV_FILE; else process.env.PLAYWRIGHT_ENV_FILE = previousEnv;
    await new Promise((resolve) => server.close(resolve));
    db.close();
  }
}
main().catch((error) => { console.error(error.stack); process.exitCode = 1; });
