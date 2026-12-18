'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { DRAMA, REPORT, targetHashFor, query } = require('./project-data');
const { operate } = require('../tools/data/session');
const { check } = require('../tools/data/mysql-plan');

const ROOT = path.resolve(__dirname, '..');
const DATE = process.env.AD_BOOK_NEEDLE_TEST_DATE || '2026-09-18';
const PREFIX = `AT_TEST_AD_BOOK_NEEDLE_${DATE.replaceAll('-', '')}_`;
const MANIFEST = path.join(ROOT, '.test-workbench', 'fixtures', `ad_book_needle_report-${DATE}.json`);
check(/^\d{4}-\d{2}-\d{2}$/.test(DATE) && new Date(DATE).toISOString().slice(0,10) === DATE, 'INVALID_TEST_DATE');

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
function ensureManifestDir() { fs.mkdirSync(path.dirname(MANIFEST), { recursive: true }); }
function readManifest() { return JSON.parse(fs.readFileSync(MANIFEST, 'utf8')); }
function saveManifest(value) {
  const next = MANIFEST + '.' + randomUUID() + '.pending';
  fs.writeFileSync(next, JSON.stringify(value, null, 2), {flag:'wx',mode:0o600,flush:true});
  fs.renameSync(next, MANIFEST);
}

function namesFor(lease) {
  check(typeof lease === 'string' && /^[a-f0-9]{12}$/.test(lease), 'NEEDLE_LEASE_REQUIRED');
  return rows.map(row => ({ ...row, user_name: row.user_name + '_' + lease }));
}
function ownedManifest() {
  const m = readManifest();
  check(m.schema_version === 2 && m.table === REPORT && m.test_date === DATE && m.target_hash === targetHashFor(DRAMA) &&
    m.status === 'ACTIVE' && JSON.stringify(namesFor(m.lease)) === JSON.stringify(m.rows), 'NEEDLE_OWNERSHIP_NOT_VERIFIED');
  return m;
}
async function selectRows(expected) {
  return query(DRAMA, { table:REPORT, columns, where:{cdate:DATE,user_name:expected.map(row=>row.user_name)}, orderBy:[{column:'user_name'}] });
}
async function seed() {
  const targetHash = targetHashFor(DRAMA);
  const lease = randomUUID().replaceAll('-', '').slice(0,12), expected = namesFor(lease);
  const request = {table:REPORT,rows:expected,expected:expected.length};
  const preview = await operate('mysql','insert',request,{purpose:'prepare',dryRun:true});
  check(preview.status === 'SUCCEEDED', preview.error || 'NEEDLE_PREVIEW_FAILED');
  check(!fs.existsSync(MANIFEST) || readManifest().status === 'CLEANED', 'NEEDLE_RECONCILE_EXISTING_MANIFEST');
  check((await selectRows(expected)).length === 0, 'NEEDLE_IDENTITY_COLLISION');
  const m = {schema_version:2, table:REPORT, database_environment:'test', test_date:DATE, user_prefix:PREFIX,
    lease, target_hash:targetHash, rows:expected, status:'INTENT'};
  ensureManifestDir();
  if (fs.existsSync(MANIFEST)) fs.renameSync(MANIFEST, MANIFEST + '.' + randomUUID() + '.history');
  fs.writeFileSync(MANIFEST, JSON.stringify(m), {flag:'wx',mode:0o600,flush:true});
  const r = await operate('mysql','insert',request,{purpose:'prepare'});
  const step = r.result?.steps?.[0];
  m.operation_id = r.operation_id;
  m.status = r.status==='SUCCEEDED' && r.transaction==='COMMITTED' && step?.verified && step.identifiers.length===expected.length ? 'ACTIVE' : 'RECONCILE';
  m.identifiers = step?.identifiers;
  m.inserted_at = new Date().toISOString();
  saveManifest(m);
  check(m.status === 'ACTIVE', 'NEEDLE_INSERT_NOT_VERIFIED');
  console.log(JSON.stringify({ seeded:true, manifest:path.relative(ROOT,MANIFEST).replaceAll(path.sep,'/'),row_count:expected.length,user_prefix:PREFIX },null,2));
}

async function validate() {
    const manifest = ownedManifest();
    const actual = await selectRows(manifest.rows);
    const byName = new Map(actual.map((row) => [row.user_name, row]));
    const checks = manifest.rows.map((expected) => {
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

    saveManifest({ ...manifest, validation: result });
    console.log(JSON.stringify(result, null, 2));
    if (!valid) process.exitCode = 1;
}

async function cleanup() {
  const m = ownedManifest();
  check(m.identifiers?.length === m.rows.length, 'NEEDLE_IDENTIFIERS_REQUIRED');
  const steps=m.rows.map((row,i)=>{
    const key=m.identifiers[i];
    check(key && Object.keys(key).length && Object.values(key).every(v=>typeof v==='string' && v!=='[REDACTED]' || Number.isSafeInteger(v)), 'NEEDLE_INVALID_KEY');
    return {op:'delete',table:REPORT,where:{...key,...row},expected:1};
  });
  const preview=await operate('mysql','batch',{steps},{purpose:'cleanup',dryRun:true});
  check(preview.status==='SUCCEEDED',preview.error || 'NEEDLE_PREVIEW_FAILED');
  saveManifest({...m,status:'CLEANING'});
  const r=await operate('mysql','batch',{steps},{purpose:'cleanup'});
  check(r.status==='SUCCEEDED' && r.transaction==='COMMITTED' && r.affectedRows===m.rows.length,'NEEDLE_CLEANUP_NOT_VERIFIED');
  const after=await selectRows(m.rows);
  check(after.length===0,'NEEDLE_RESIDUAL_ROWS');
  const output={cleaned:true,table:REPORT,test_date:DATE,user_prefix:PREFIX,before_count:m.rows.length,deleted_count:r.affectedRows,after_count:0,cleaned_at:new Date().toISOString()};
  saveManifest({...m,status:'CLEANED',cleanup:output,cleanup_operation:r.operation_id});
  console.log(JSON.stringify(output,null,2));
}

async function main() {
  const command = process.argv[2] || 'seed';
  if (command === 'seed') return seed();
  if (command === 'validate') return validate();
  if (command === 'cleanup') return cleanup();
  throw new Error(`Usage: node scripts/ad-book-needle-report.js <seed|validate|cleanup>`);
}
async function runExclusive() {
  ensureManifestDir();
  const lock = MANIFEST + '.lock';
  fs.writeFileSync(lock, String(process.pid), {flag:'wx',mode:0o600});
  try { await main(); } finally { fs.unlinkSync(lock); }
}
runExclusive().catch((error) => { console.error(error.code || error.message); process.exitCode = 1; });
