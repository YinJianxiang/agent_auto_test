'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const config = require('../tools/data/config');
const clients = require('../tools/data/clients');
const session = require('../tools/data/session');
const {mysqlConnectionOptions,queryReadOnly,executeWrite} = require('../tools/database');
const {fixturePlan,withTaskFixtures,recoverFixtures} = require('../tools/data-fixtures');
const {fixtureConfig} = require('./helpers/fixture-database');
const {performAction} = require('../tools/playwright-runner');
function setup(t) {
  const env = {DATA_ENVIRONMENT:'market-admin-test',DB_HOST:'localhost',DB_PORT:'3306',DB_NAME:'fixture_test',DB_USER:'project',DB_PASSWORD:'project-value',DATA_MYSQL_WRITE:'true',DATA_MYSQL_WRITE_TARGET:'localhost:3306/fixture_test',DATA_MYSQL_WRITE_TABLES:'customers,orders'};
  t.mock.method(config,'load',root=>{assert.equal(root,path.resolve(__dirname,'..'));return {env,timeout:2500};});
  t.mock.method(clients,'openMysql',()=>assert.fail('unexpected connection'));
  t.mock.method(session,'operate',()=>assert.fail('unexpected execution'));
  const c=fixtureConfig();
  c.task.environment_ref='market-admin-test';
  c.environment.database={driver:'mysql'};
  return {...c,env};
}
test('ambiguous fixture commit leaves a reconciliation marker, no cleanup and no raw error replay',async t=>{
  const {db,connect}=require('./helpers/fixture-database').fixtureDatabase();
  const manifestDirectory=fs.mkdtempSync(path.join(os.tmpdir(),'lease-unknown-'));
  t.after(()=>{db.close();fs.rmSync(manifestDirectory,{recursive:true,force:true});});
  let opened=0;
  const options={...fixtureConfig(),manifestDirectory,execute:assert.fail,connect:async()=>{
    opened++;const c=await connect();const commit=c.commit;
    c.commit=async()=>{await commit();throw Error('private-driver-error');};return c;
  }};
  await assert.rejects(withTaskFixtures(options),/FIXTURE_COMMIT_UNKNOWN/);
  const manifestFile=path.join(manifestDirectory,fs.readdirSync(manifestDirectory)[0]);
  const content=fs.readFileSync(manifestFile,'utf8');assert.doesNotMatch(content,/private-driver-error/);
  assert.equal(JSON.parse(content).status,'reconciliation-required');
  await assert.rejects(recoverFixtures({...options,manifestFile}),/RECONCILIATION_REQUIRED/);
  assert.equal(opened,1);assert.equal(db.prepare('SELECT COUNT(*) AS n FROM orders').get().n,1);
});
test('legacy SQL action snapshots omit parameters and SQL across all aliases',()=>{
  const {redact}=require('../tools/common');
  for(const action of ['db-query','db-write','db-execute','database-write','sql-execute']) {
    const input={action,sql:'private-query',params:['private-param'],expect:{scalar:'private-expect'}};
    assert.doesNotMatch(JSON.stringify(redact(input)),/private/);assert.equal(input.sql,'private-query');
  }
});
test('legacy configuration is constrained to project, never process credentials or supplied URL',t=>{
  const {env,environment}=setup(t);
  const original=process.env.DATABASE_URL;
  try {
    process.env.DATABASE_URL='mysql://example.invalid/other';
    const options=mysqlConnectionOptions({database:{user:'untrusted',password:'untrusted'}});
    assert.equal(options.user,'project');assert.equal(options.password,'project-value');assert.equal(options.multipleStatements,false);
    for(const database of [{url:'mysql://example.invalid/db'},{host:'example.invalid'},{hostFromEnv:'UNKNOWN'}])assert.throws(()=>mysqlConnectionOptions({database}),/TARGET_MISMATCH/);
    delete env.DB_USER;assert.throws(()=>mysqlConnectionOptions(environment),/DATABASE_CONFIG_REQUIRED/);
  } finally { if(original===undefined)delete process.env.DATABASE_URL;else process.env.DATABASE_URL=original; }
});
test('legacy SELECT uses read-only transaction, bound parameters and rollback',async t=>{
  const {environment}=setup(t),calls=[];
  clients.openMysql.mock.mockImplementation(async options=>{
    assert.equal(options.user,'project');return {
      query:async({sql})=>calls.push(sql),execute:async({sql},params)=>{calls.push([sql,params]);return [[{n:3}],[{name:'n'}]];},
      rollback:async()=>calls.push('rollback'),end:async()=>calls.push('end')};
  });
  const result=await queryReadOnly({environment,sql:'SELECT ? AS n',params:[3]});
  assert.deepEqual(result,{rowCount:1,fields:['n'],rows:[{n:3}]});
  assert.deepEqual(calls,['START TRANSACTION READ ONLY',['SELECT ? AS n',[3]],'rollback','end']);
});
test('legacy DML maps placeholders to unified operations and propagates controls',async t=>{
  const {environment}=setup(t),calls=[];
  session.operate.mock.mockImplementation(async(...args)=>{calls.push(args);return {status:'SUCCEEDED',transaction:'COMMITTED',affectedRows:1,operation_id:'receipt',result:{steps:[{primaryKey:['id'],identifiers:[{id:42}]}]}};});
  const insert=await executeWrite({environment,sql:'INSERT INTO `orders` (`name`) VALUES (?)',params:['demo']});
  assert.equal(insert.insertId,42);
  await executeWrite({environment,sql:'UPDATE orders SET name = ?, amount = ? WHERE id = ? AND tenant = ?',params:['test',0,42,1],expected:1});
  await executeWrite({environment,sql:'DELETE FROM orders WHERE id = ?;',params:[42]});
  assert.deepEqual(calls,[['mysql','insert',{table:'orders',rows:[{name:'demo'}]},{purpose:'prepare'}],['mysql','update',{table:'orders',values:{name:'test',amount:0},where:{id:42,tenant:1},expected:1},{purpose:'prepare'}],['mysql','delete',{table:'orders',where:{id:42}},{purpose:'prepare'}]]);
  session.operate.mock.mockImplementation(async()=>({status:'FAILED',transaction:'COMMIT_UNKNOWN',operation_id:'audit-id'}));
  await assert.rejects(executeWrite({environment,sql:'DELETE FROM orders WHERE id=?',params:[1]}),e=>e.retryable===false&&/COMMIT_UNKNOWN.*audit-id/.test(e.message));
});
test('unsupported legacy DML and runner write without task/run policy cannot reach any client',async t=>{
  const {environment}=setup(t);
  for(const sql of ['DELETE FROM orders','REPLACE INTO orders(id) VALUES (?)','DELETE FROM other.orders WHERE id=?','DELETE FROM orders WHERE id=? OR 1=1','UPDATE orders SET qty=qty+1 WHERE id=?','DELETE FROM orders WHERE id=? /* ok */']) {
    await assert.rejects(executeWrite({environment,sql,params:[1],allowFullTable:true}),/DB_WRITE/);
  }
  await assert.rejects(performAction({}, {action:'db-write',sql:'DELETE FROM orders WHERE id=?',params:[1]},{environment,values:{}}),/NOT_AUTHORIZED/);
  assert.equal(clients.openMysql.mock.callCount(),0);assert.equal(session.operate.mock.callCount(),0);
});
test('fixture plan checks project target, enabled flag, table allowlist and cumulative budget before prepare or recovery',async t=>{
  const {task,environment,env}=setup(t);assert.equal(fixturePlan(task,environment).tables.length,2);
  for(const [k,v,code] of [['DATA_MYSQL_WRITE','false',/WRITE_DISABLED/],['DATA_MYSQL_WRITE_TABLES','customers',/TABLE_DENIED/],['DATA_MYSQL_WRITE_TARGET','other',/TARGET_DENIED/],['DATA_MYSQL_MAX_AFFECTED','1',/ROW_LIMIT/]]) {
    const prev=env[k];env[k]=v;
    await assert.rejects(withTaskFixtures({task,environment}),code);
    await assert.rejects(recoverFixtures({task,environment,manifestFile:'missing'}),code);
    env[k]=prev;
  }
  assert.equal(clients.openMysql.mock.callCount(),0);
});
test('fixture adapter injection cannot override real connection or bypass approval using SQLite marker',async t=>{
  const {task,environment}=setup(t);
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'legacy-fixture-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const options={task,environment,manifestDirectory:dir,execute:()=>assert.fail(),connect:()=>assert.fail('must reject override')};
  await assert.rejects(withTaskFixtures(options),/OVERRIDE_DENIED/);
  environment.database=fixtureConfig().environment.database;
  await assert.rejects(withTaskFixtures({...options,connect:undefined}),/SQLITE_ADAPTER_REQUIRED/);
  assert.equal(clients.openMysql.mock.callCount(),0);
});
