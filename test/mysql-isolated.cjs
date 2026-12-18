'use strict';
// Deliberately outside *.test.js: never run during an offline regression.
const { randomUUID } = require('node:crypto');
const path = require('node:path');
const fs = require('node:fs');
const assert = require('node:assert/strict');
const {openMysql} = require('../tools/data/clients');
const { load, targets } = require('../tools/data/config');
const { plan, quote, check } = require('../tools/data/mysql-plan');
const { execute } = require('../tools/data/mysql');

async function main() {
  check(process.argv.length === 3 && process.argv[2] === '--isolated', 'OPT_IN_REQUIRED');
  const root = path.resolve(__dirname, '..');
  const config = load(root);
  check(config.env.DATA_ENVIRONMENT === 'market-admin-test', 'ENVIRONMENT_DENIED');
  const node = targets('mysql', config.env).nodes?.[0];
  check(node, 'MYSQL_CONFIG_MISSING');
  const id = randomUUID().replaceAll('-', '');
  const table = `cli_probe_${id}`, target = quote(table);
  const dir = path.join(root,'.test-workbench','data','audit');
  fs.mkdirSync(dir,{recursive:true});
  const file = path.join(dir,`${id}.isolated.jsonl`);
  function log(event) {
    const line = JSON.stringify({time:new Date().toISOString(),table,...event});
    fs.appendFileSync(file,line+'\n',{mode:0o600,flush:true});
    console.log(line);
  }
  // Only this process and the generated table. No input for table names, SQL or connection overrides.
  const scoped = { ...config, env:{...config.env, DATA_MYSQL_WRITE:'true', DATA_MYSQL_WRITE_TABLES:table,
    DATA_MYSQL_WRITE_TARGET:`${node.host}:${node.port}/${node.database}`,DATA_MYSQL_MAX_AFFECTED:'3'} };
  const c = await openMysql({...node,connectTimeout:config.timeout});
  let created = false;
  const query = async (sql,params=[]) => (await c.query({sql,timeout:config.timeout},params))[0];
  const ownership = () => query('SELECT TABLE_COMMENT AS marker FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME=?',[table]);
  const snapshot = async () => (await query(`SELECT label, revision FROM ${target} ORDER BY label`)).map(r=>[r.label,r.revision]);
  async function step(name,action,input,wanted,expectedRows,error) {
    const audit = {operation_id:randomUUID(),operation:action,retryable:false};
    let failure;
    try { await execute(plan(action,input,scoped,audit),audit); }
    catch(e) { failure=e.code || e.message; }
    const actual = await snapshot();
    log({name,...audit, error:failure && ['AFFECTED_MISMATCH','ROW_LIMIT','ER_DUP_ENTRY','INDIRECT_WRITE_DENIED','METADATA_VISIBILITY_REQUIRED','KEY_UNAVAILABLE','IDENTITY_REQUIRED'].includes(failure)?failure:failure?'EXECUTION_FAILED':undefined, rows:actual});
    assert.equal(failure,error);
    assert.equal(audit.transaction,error?'ROLLED_BACK':'COMMITTED');
    assert.equal(audit.affectedRows,wanted);
    assert.deepEqual(actual,expectedRows);
  }
  try {
    log({name:'intent'});
    assert.equal((await ownership()).length,0);
    await query(`CREATE TABLE ${target} (id INT NOT NULL AUTO_INCREMENT PRIMARY KEY, label VARCHAR(20) NOT NULL UNIQUE, revision INT NOT NULL DEFAULT 0) ENGINE=InnoDB COMMENT='${id}'`);
    created = true;
    assert.equal((await ownership())[0]?.marker,id);
    const a = [['a',0]], abc = [...a,['b',0],['c',0]];
    const changed = [['a',1],['b',2],['c',2]];
    const add = (...labels) => ({table,rows:labels.map(label=>({label})),expected:labels.length});
    const update = (label,revision) => ({table,where:{label},values:{revision}});
    await step('single insert','insert',add('a'),1,a);
    await step('bulk insert','insert',add('b','c'),2,abc);
    await step('single update','update',{...update('a',1),expected:1},1,[['a',1],...abc.slice(1)]);
    await step('bulk update','update',{...update(['b','c'],2),expected:2},2,changed);
    await step('duplicate rollback','batch',{steps:[{op:'update',...update('a',9)},{op:'insert',...add('b')}]},0,changed,'ER_DUP_ENTRY');
    await step('expected rollback','update',{...update('a',9),expected:2},0,changed,'AFFECTED_MISMATCH');
    await step('limit rollback','batch',{steps:[{op:'update',...update('a',9)},{op:'delete',table,where:{label:['a','b','c']}}]},0,changed,'ROW_LIMIT');
    await step('batch commit','batch',{steps:[{op:'insert',...add('d')},{op:'update',...update('d',3),expected:1}]},2,[...changed,['d',3]]);
    await step('single delete','delete',{table,where:{label:'d'},expected:1},1,changed);
    await step('bulk delete','delete',{table,where:{label:['a','b','c']},expected:3},3,[]);
    assert.equal((await ownership())[0]?.marker,id);
    await query(`ALTER TABLE ${target} DROP COLUMN id, DROP INDEX label, MODIFY label VARCHAR(20) NULL, ADD COLUMN day_code VARCHAR(10) NULL, ADD UNIQUE KEY uk_day_label (day_code,label)`);
    scoped.env.DATA_MYSQL_UNIQUE_INDEXES=table+':uk_day_label';
    const identity={day_code:'day1',label:'a'};
    await step('nullable identity denied','insert',{table,rows:[{day_code:null,label:'bad'}]},0,[],'KEY_UNAVAILABLE');
    await step('incomplete identity denied','insert',{table,rows:[identity],identity:{label:'a'}},0,[],'IDENTITY_REQUIRED');
    await step('unique insert','insert',{table,rows:[identity],identity},1,a);
    await step('unique update','update',{table,where:identity,values:{revision:1},expected:1},1,[['a',1]]);
    await step('unique delete','delete',{table,where:identity,expected:1},1,[]);
  } finally {
    try {
      if (created) {
        assert.match(table,/^cli_probe_[a-f0-9]{32}$/);
        assert.equal((await ownership())[0]?.marker,id);
        await query(`DROP TABLE ${target}`);
        const remaining = (await ownership()).length;
        log({name:'cleanup',remainingTables:remaining});
        assert.equal(remaining,0);
      }
    } finally { c.destroy(); }
  }
}
main().catch(e=>{console.error(JSON.stringify({status:'FAILED',code:e.code || 'CHECK_FAILED'}));process.exitCode=1;});
