'use strict';

const fs = require('node:fs');
const path = require('node:path');
const mysql = require('mysql2/promise');

const ROOT = path.resolve(__dirname, '..');
const DATE = process.env.AD_BOOK_NEEDLE_TEST_DATE || '2026-09-18';
const PREFIX = `AT_TEST_AD_BOOK_NEEDLE_${DATE.replaceAll('-', '')}_`;
const MANIFEST = path.join(ROOT, '.test-workbench', 'fixtures', `ad_book_needle_report-${DATE}.json`);
const ENV_FILE = process.env.AD_CONTROL_ENV_FILE || 'D:/Project/ad_control_skill/.env';

function loadEnv(file) {
  if (!fs.existsSync(file)) throw new Error(`ENV_FILE_NOT_FOUND: ${file}`);
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const match = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/);
    if (!match || match[1] in process.env) continue;
    process.env[match[1]] = match[2].replace(/^['"]|['"]$/g, '');
  }
}

function requireEnv(name) {
  const value = process.env[name];
  if (!value) throw new Error(`MISSING_ENV: ${name}`);
  return value;
}

function connectionOptions() {
  if (process.env.AD_CONTROL_DB_ENV !== 'test') {
    throw new Error(`REFUSE_NON_TEST_DB: AD_CONTROL_DB_ENV=${process.env.AD_CONTROL_DB_ENV || '(unset)'}`);
  }
  return {
    host: requireEnv('AD_CONTROL_DB_HOST'),
    port: Number(process.env.AD_CONTROL_DB_PORT || 3306),
    user: requireEnv('AD_CONTROL_DB_USER'),
    password: requireEnv('AD_CONTROL_DB_PASSWORD'),
    database: requireEnv('AD_CONTROL_DB_NAME'),
    charset: 'utf8mb4',
    multipleStatements: false,
  };
}

const rows = [
  {
    cdate: DATE, user_name: `${PREFIX}HIT`, deploy_group: 'GZ', book_id: '41000301963',
    user_create_needle_material_count: 3, needle_material_count: 8, dym_material_count: 12, drama_type: 2,
    iaa_cbo_plan_num: 5, iaa_cbo_consume: 100.00, iaa_cbo_income: 30.00,
    iap_cbo_plan_num: 4, iap_cbo_consume: 200.00, iap_cbo_income: 100.00,
    r3_plan_num: 3, r3_consume: 50.00, r3_total_income: 100.00, r3_aweme_id_num: 2,
  },
  {
    cdate: DATE, user_name: `${PREFIX}BOUNDARY`, deploy_group: 'DX', book_id: '41000340407',
    user_create_needle_material_count: 1, needle_material_count: 10, dym_material_count: 10, drama_type: 1,
    iaa_cbo_plan_num: 1, iaa_cbo_consume: 10.00, iaa_cbo_income: 2.00,
    iap_cbo_plan_num: 1, iap_cbo_consume: 10.00, iap_cbo_income: 4.00,
    r3_plan_num: 1, r3_consume: 10.00, r3_total_income: 10.00, r3_aweme_id_num: 1,
  },
  {
    cdate: DATE, user_name: `${PREFIX}LOWROI`, deploy_group: '南京', book_id: '41000340407',
    user_create_needle_material_count: 2, needle_material_count: 11, dym_material_count: 12, drama_type: 1,
    iaa_cbo_plan_num: 2, iaa_cbo_consume: 10.01, iaa_cbo_income: 1.00,
    iap_cbo_plan_num: 2, iap_cbo_consume: 10.01, iap_cbo_income: 3.00,
    r3_plan_num: 2, r3_consume: 11.00, r3_total_income: 11.00, r3_aweme_id_num: 1,
  },
  {
    cdate: DATE, user_name: `${PREFIX}PASS`, deploy_group: '杭州', book_id: '41000301963',
    user_create_needle_material_count: 4, needle_material_count: 14, dym_material_count: 15, drama_type: 2,
    iaa_cbo_plan_num: 6, iaa_cbo_consume: 11.00, iaa_cbo_income: 3.00,
    iap_cbo_plan_num: 5, iap_cbo_consume: 11.00, iap_cbo_income: 5.00,
    r3_plan_num: 4, r3_consume: 20.00, r3_total_income: 45.00, r3_aweme_id_num: 3,
  },
];

const columns = [
  'cdate', 'user_name', 'deploy_group', 'book_id', 'user_create_needle_material_count',
  'needle_material_count', 'dym_material_count', 'drama_type', 'iaa_cbo_plan_num', 'iaa_cbo_consume',
  'iaa_cbo_income', 'iap_cbo_plan_num', 'iap_cbo_consume', 'iap_cbo_income', 'r3_plan_num',
  'r3_consume', 'r3_total_income', 'r3_aweme_id_num',
];
const placeholders = columns.map(() => '?').join(', ');
const insertSql = `INSERT INTO ad_book_needle_report (${columns.join(', ')}) VALUES (${placeholders})`;
const keyWhere = `(cdate, deploy_group, book_id, user_name)`;

function valuesFor(row) { return columns.map((column) => row[column]); }
function ensureManifestDir() { fs.mkdirSync(path.dirname(MANIFEST), { recursive: true }); }
function readManifest() { return JSON.parse(fs.readFileSync(MANIFEST, 'utf8')); }
function saveManifest(value) { ensureManifestDir(); fs.writeFileSync(MANIFEST, JSON.stringify(value, null, 2), 'utf8'); }

async function selectRows(connection) {
  const names = rows.map((row) => row.user_name);
  const [result] = await connection.query(
    `SELECT * FROM ad_book_needle_report WHERE user_name LIKE ? ORDER BY user_name`,
    [`${PREFIX}%`],
  );
  return result.filter((row) => names.includes(row.user_name));
}

async function seed() {
  loadEnv(ENV_FILE);
  const connection = await mysql.createConnection(connectionOptions());
  try {
    await connection.beginTransaction();
    const [previous] = await connection.query(
      `SELECT * FROM ad_book_needle_report WHERE user_name LIKE ? ORDER BY user_name`, [`${PREFIX}%`],
    );
    if (previous.length) {
      await connection.query(`DELETE FROM ad_book_needle_report WHERE user_name LIKE ?`, [`${PREFIX}%`]);
    }
    for (const row of rows) await connection.query(insertSql, valuesFor(row));
    const inserted = await selectRows(connection);
    await connection.commit();
    const manifest = {
      schema_version: 1,
      table: 'ad_book_needle_report',
      database_environment: 'test',
      test_date: DATE,
      user_prefix: PREFIX,
      inserted_at: new Date().toISOString(),
      rows,
      previous_rows: previous,
      inserted_rows: inserted,
    };
    saveManifest(manifest);
    console.log(JSON.stringify({ seeded: true, manifest: path.relative(ROOT, MANIFEST).replaceAll(path.sep, '/'), row_count: inserted.length, user_prefix: PREFIX }, null, 2));
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally { await connection.end(); }
}

async function validate() {
  loadEnv(ENV_FILE);
  const connection = await mysql.createConnection(connectionOptions());
  try {
    const actual = await selectRows(connection);
    const byName = new Map(actual.map((row) => [row.user_name, row]));
    const checks = rows.map((expected) => {
      const row = byName.get(expected.user_name);
      const iaaRoi = row && Number(row.iaa_cbo_consume) ? Number(row.iaa_cbo_income) / Number(row.iaa_cbo_consume) : null;
      const iapRoi = row && Number(row.iap_cbo_consume) ? Number(row.iap_cbo_income) / Number(row.iap_cbo_consume) : null;
      return {
        user_name: expected.user_name,
        exists: Boolean(row),
        iaa_roi: iaaRoi,
        iap_roi: iapRoi,
        iaa_hit: Boolean(row && Number(row.iaa_cbo_consume) > 10 && iaaRoi > 0.2),
        iap_hit: Boolean(row && Number(row.iap_cbo_consume) > 10 && iapRoi > 0.4),
      };
    });
    const valid = actual.length === rows.length && checks.every((check) => check.exists);
    const result = { validated_at: new Date().toISOString(), table: 'ad_book_needle_report', test_date: DATE, user_prefix: PREFIX, valid, row_count: actual.length, checks, rows: actual };
    const manifest = fs.existsSync(MANIFEST) ? readManifest() : {};
    saveManifest({ ...manifest, validation: result });
    console.log(JSON.stringify(result, null, 2));
    if (!valid) process.exitCode = 1;
  } finally { await connection.end(); }
}

async function cleanup() {
  loadEnv(ENV_FILE);
  const connection = await mysql.createConnection(connectionOptions());
  try {
    const [before] = await connection.query(`SELECT COUNT(*) AS count FROM ad_book_needle_report WHERE user_name LIKE ?`, [`${PREFIX}%`]);
    const [result] = await connection.query(`DELETE FROM ad_book_needle_report WHERE user_name LIKE ?`, [`${PREFIX}%`]);
    const [after] = await connection.query(`SELECT COUNT(*) AS count FROM ad_book_needle_report WHERE user_name LIKE ?`, [`${PREFIX}%`]);
    const output = { cleaned: true, table: 'ad_book_needle_report', test_date: DATE, user_prefix: PREFIX, before_count: Number(before[0].count), deleted_count: result.affectedRows, after_count: Number(after[0].count), cleaned_at: new Date().toISOString() };
    if (fs.existsSync(MANIFEST)) saveManifest({ ...readManifest(), cleanup: output });
    console.log(JSON.stringify(output, null, 2));
  } finally { await connection.end(); }
}

async function main() {
  const command = process.argv[2] || 'seed';
  if (command === 'seed') return seed();
  if (command === 'validate') return validate();
  if (command === 'cleanup') return cleanup();
  throw new Error(`Usage: node scripts/ad-book-needle-report.js <seed|validate|cleanup>`);
}
main().catch((error) => { console.error(error.stack || error.message); process.exitCode = 1; });
