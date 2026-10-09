'use strict';

// Scenario configuration only: all writes, ownership, rollback and recovery use
// the framework's shared data-fixtures lifecycle.
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const mysql = require('mysql2/promise');
const { loadEnvFile } = require('../tools/integrations/tapd');
const { withTaskFixtures } = require('../tools/data-fixtures');

function readEnv(file) {
  const result = {};
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/);
    if (m) result[m[1]] = m[2].replace(/^['"]|['"]$/g, '');
  }
  return result;
}
function runUi(date) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [path.join(__dirname, 'verify-drama-id-filter.js')], {
      windowsHide: true, env: { ...process.env, FILTER_BASELINE_START: date, FILTER_BASELINE_END: date },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let output = '';
    child.stdout.on('data', (chunk) => { output += chunk; });
    child.stderr.resume();
    child.on('error', reject);
    child.on('close', () => {
      try { resolve(JSON.parse(output)); } catch { reject(new Error('UI_REPORT_UNAVAILABLE')); }
    });
  });
}

async function main() {
  loadEnvFile();
  const testConfig = readEnv(process.env.AD_CONTROL_ENV_FILE || 'D:/Project/ad_control_skill/.env');
  if (testConfig.AD_CONTROL_DB_ENV !== 'test') throw new Error('VERIFIED_TEST_CONFIG_REQUIRED');
  for (const key of ['HOST', 'PORT', 'NAME', 'USER', 'PASSWORD']) {
    const fallback = key === 'PORT' ? '3306' : undefined;
    if (!process.env[`DB_${key}`] || process.env[`DB_${key}`] !== (testConfig[`AD_CONTROL_DB_${key}`] || fallback)) {
      throw new Error(`TEST_CONFIG_MISMATCH: ${key}`);
    }
  }
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const directory = path.resolve(__dirname, '../.test-workbench/reports/drama-fixtures', stamp);
  fs.mkdirSync(directory, { recursive: true });
  const report = { requirement: '1166882899001024836', outcome: 'BLOCKED', scope: 'Shared fixture lifecycle + live UI; synthetic isolated deploy_group; not ETL validation' };
  const injectFailure = process.argv.includes('--fail-after-ui');
  report.inject_failure = injectFailure;
  const date = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  const connection = { host: process.env.DB_HOST, port: Number(process.env.DB_PORT), database: process.env.DB_NAME,
    user: process.env.DB_USER, password: process.env.DB_PASSWORD, connectTimeout: 10000 };
  let db;
  try {
    db = await mysql.createConnection(connection);
    const [existing] = await db.execute('SELECT COUNT(*) AS n FROM ad_book_needle_report WHERE cdate = ?', [date]);
    if (Number(existing[0].n) !== 0) throw new Error('TODAY_NOT_EMPTY: choose a separate reviewed date before using this benchmark');
    const [books] = await db.execute("SELECT book_id, MAX(drama_type) AS drama_type FROM ad_book_needle_report WHERE user_name = '-1' GROUP BY book_id ORDER BY book_id LIMIT 2");
    if (books.length !== 2) throw new Error('TWO_EXISTING_BOOK_REFERENCES_REQUIRED');
    const rows = books.flatMap((book) => ['-1', 'fixture-person'].map((user) => ({
      cdate: date, book_id: book.book_id, drama_type: book.drama_type, user_name: user,
      needle_material_count: 10, dym_material_count: 20, user_create_needle_material_count: 2,
      iaa_cbo_plan_num: 2, iaa_cbo_consume: 100, iaa_cbo_income: 30,
      iap_cbo_plan_num: 2, iap_cbo_consume: 100, iap_cbo_income: 50,
      r3_plan_num: 2, r3_consume: 100, r3_total_income: 80, r3_aweme_id_num: 1,
    })));
    const task = { test_task_id: `DRAMA-FIXTURE-${stamp}`, execution_policy: {
      allowed: ['test-data-create', 'direct-db-write', 'db-read'], forbidden: [] },
      data_fixtures: [{ id: 'dramas', table: 'report', rows }] };
    const environment = { database_mode: 'read-write', database: {
      hostFromEnv: 'DB_HOST', portFromEnv: 'DB_PORT', databaseFromEnv: 'DB_NAME',
      userFromEnv: 'DB_USER', passwordFromEnv: 'DB_PASSWORD' },
      fixture_policy: { enabled: true, environment: 'test',
        target: { host: connection.host, port: connection.port, database: connection.database },
        tables: { report: { name: 'ad_book_needle_report', lease_column: 'deploy_group' } } } };
    for (const [name, value] of [['task.json', task], ['environment.json', environment]]) {
      fs.writeFileSync(path.join(directory, name), JSON.stringify(value, null, 2));
    }
    report.date = date;
    report.created_rows = rows.length;
    report.book_ids = books.map((b) => b.book_id);
    const result = await withTaskFixtures({ task, environment, manifestDirectory: path.join(directory, 'fixtures'),
      runId: task.test_task_id, execute: async (values) => {
        report.lease = values.fixtures.dramas.lease;
        const ui = await runUi(date);
        report.ui = ui;
        if (ui.outcome !== 'PASS' || Object.values(ui.baseline_counts || {}).some((n) => n !== 2)
            || ui.tables?.length !== 3 || ui.tables.some((t) => t.actual_rows !== 1)
            || !report.book_ids.includes(ui.selected_drama_id)) throw new Error('SEEDED_UI_VALIDATION_FAILED');
        if (injectFailure) throw new Error('INJECTED_EXECUTION_FAILURE');
      } });
    report.fixture = result.fixture;
    report.outcome = 'PASS';
  } catch (error) {
    report.reason = error.code || error.message.split('\n')[0];
    report.cause = error.cause?.code || error.cause?.message?.split('\n')[0];
    report.outcome = 'BLOCKED';
  } finally {
    if (db) {
      try {
        if (report.lease) {
          const [remaining] = await db.execute('SELECT COUNT(*) AS n FROM ad_book_needle_report WHERE deploy_group = ?', [report.lease]);
          report.remaining_owned_rows = Number(remaining[0].n);
          if (report.remaining_owned_rows !== 0) report.outcome = 'ERROR';
          else {
            const after = await runUi(date);
            report.after_cleanup = { report_file: after.report_file, outcome: after.outcome, data: after.data_precondition };
            const empty = after.outcome === 'BLOCKED' && after.data_precondition?.reason === 'NO_POSITIVE_TEST_DATA'
              && after.data_precondition.attempts.length === 1
              && after.data_precondition.attempts[0].counts.every((n) => n === 0);
            if (!empty) { report.outcome = 'ERROR'; report.cleanup_check = 'BUSINESS_VIEW_NOT_EMPTY'; }
            else if (injectFailure && report.cause === 'INJECTED_EXECUTION_FAILURE') {
              report.outcome = 'PASS';
              report.validation = 'Injected execution failure was propagated; owned rows cleaned; business reads empty';
            }
          }
        }
      } catch { report.outcome = 'ERROR'; report.cleanup_check = 'FAILED'; }
      await db.end();
    }
    const file = path.join(directory, 'report.json');
    fs.writeFileSync(file, JSON.stringify(report, null, 2));
    console.log(JSON.stringify({ report_file: file, ...report }, null, 2));
  }
  if (report.outcome !== 'PASS') process.exitCode = 1;
}
main().catch((error) => { console.error(error.code || error.message); process.exitCode = 1; });
