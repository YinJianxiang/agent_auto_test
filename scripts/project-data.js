'use strict';
// Bridge historical fixture policies to the same project-only target as data/session.
const path = require('node:path');
const { ROOT, readDocument, hashDefinition } = require('../tools/common');
const { load, targets } = require('../tools/data/config');
const { check } = require('../tools/data/mysql-plan');
const { operate } = require('../tools/data/session');
const { fixturePlan } = require('../tools/data-fixtures');
const TOP = 'top-drama-test', DRAMA = 'drama-fixture-test', EXTERNAL = 'external-review-test';
const DAY = 'ad_advertiser_dash_base_metrics_v2_day';
const REPORT = 'ad_book_needle_report';

function project(ref) {
  check([TOP, DRAMA, EXTERNAL].includes(ref), 'UNEXPECTED_SCRIPT_ENVIRONMENT');
  const file = path.join(ROOT, 'environments', ref + '.json');
  const fs = require('node:fs');
  check(fs.realpathSync(file)===file && fs.lstatSync(file).isFile(),'SCRIPT_ENV_LINK_DENIED');
  const environment = readDocument(file);
  const config = load(ROOT), { env } = config;
  check(env.DATA_ENVIRONMENT === 'market-admin-test', 'ENVIRONMENT_DENIED');
  const node = targets('mysql', env).nodes?.[0];
  const policy = environment.fixture_policy;
  check(node && policy?.environment === 'test' && policy.enabled && policy.target &&
    ['host','port','database'].every(k => node[k] === policy.target[k]), 'SCRIPT_DATABASE_TARGET_MISMATCH');
  return { config, environment, node, targetHash:hashDefinition({host:node.host,port:node.port,database:node.database}) };
}

// Prevent a runner override from retargeting the fixture relative to its readback.
function authorizeFixtures(ref, task) {
  const { config, environment, targetHash } = project(ref);
  for (const key of ['PLAYWRIGHT_ENV_FILE','HARNESS_PROJECT_CONFIG']) {
    check(!config.env[key] && !process.env[key], 'SCRIPT_ENV_OVERRIDE_DENIED');
  }
  check(task.environment_ref===ref && task.data_fixtures?.length, 'SCRIPT_FIXTURE_ENVIRONMENT_REQUIRED');
  const approved=fixturePlan(task,environment);
  check(!approved.offline && approved.target_hash===targetHash,'SCRIPT_DATABASE_TARGET_MISMATCH');
  return environment;
}
function authorizeTop(task) { return authorizeFixtures(TOP,task); }
function verifyManifest(ref, manifest) {
  const {targetHash,environment}=project(ref);
  check(manifest.target_hash===targetHash && manifest.status==='cleaned' && manifest.tables?.length,'SCRIPT_MANIFEST_MISMATCH');
  const allowed=Object.values(environment.fixture_policy.tables);
  check(manifest.tables.every(t=>allowed.some(a=>a.name===t.table && a.lease_column===t.lease_column)), 'SCRIPT_MAPPING_MISMATCH');
  return manifest.lease;
}
async function query(ref,input,{allowMore=false}={}) {
  project(ref);
  const r=await operate('mysql','query',input,{purpose:'verify'});
  check(r.status==='SUCCEEDED' && Array.isArray(r.result?.rows) && (allowMore || r.result.truncated===false),'SCRIPT_QUERY_INCOMPLETE');
  return r.result.rows;
}
async function count(ref,table,column,leases) {
  const ids=[...new Set(leases)];
  check(ids.length && ids.every(id=>typeof id==='string' && /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(id)),'SCRIPT_LEASE_REQUIRED');
  check(Object.values(project(ref).environment.fixture_policy.tables).some(a=>a.name===table && a.lease_column===column),'SCRIPT_MAPPING_MISMATCH');
  let total=0;
  for(let i=0;i<ids.length;i+=500){
    const rows=await query(ref,{table,columns:[{fn:'COUNT',column:'*',as:'n'}],where:{[column]:ids.slice(i,i+500)},limit:1});
    check(rows.length===1 && /^\d+$/.test(String(rows[0].n)) && Number.isSafeInteger(total+Number(rows[0].n)),'SCRIPT_COUNT_INVALID');
    total+=Number(rows[0].n);
  }
  return total;
}
async function assertTopClean(manifest) {
  const lease=verifyManifest(TOP,manifest);
  check(manifest.tables.some(t=>t.table===DAY),'SCRIPT_DAY_TABLE_REQUIRED');
  check(await count(TOP,DAY,'dept_name',[lease])===0,'RESIDUAL_TEST_DATA');
}
module.exports={TOP,DRAMA,EXTERNAL,DAY,REPORT,targetHashFor:ref=>project(ref).targetHash,
  authorizeFixtures,authorizeTop,verifyManifest,query,count,assertTopClean};
