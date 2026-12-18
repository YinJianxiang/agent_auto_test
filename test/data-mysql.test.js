'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), os = require('node:os');
const { run } = require('../tools/data-cli');

const env = `DATA_ENVIRONMENT=market-admin-test
TEST_DB_HOST=db.invalid
TEST_DB_USER=writer
TEST_DB_PASSWORD=hidden-credential
TEST_DB_NAME=sandbox
DATA_MYSQL_WRITE=true
DATA_MYSQL_WRITE_TARGET=db.invalid:3306/sandbox
DATA_MYSQL_WRITE_TABLES=items
DATA_MYSQL_MAX_AFFECTED=4`;
const columns = [{ Field:'id', Key:'PRI', Extra:'auto_increment' }, { Field:'name' }, { Field:'password', Default:'hidden-default' }];
const insert = { table:'items', rows:[{ name:'one', password:'hidden-value' }] };
const update = { table:'items', where:{ id:[1,2] }, values:{ name:'new' } };
const remove = { table:'items', where:{ id:1 } };
function project(t, config = env) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mysql-cli-'));
  t.after(() => fs.rmSync(root, { recursive:true, force:true }));
  fs.writeFileSync(path.join(root, '.env'), config);
  const log = [], state = { log, rows:[], root };
  let pending;
  async function dispatch({sql}, params = []) {
    log.push({sql, params});
    if (state.fail && state.fail.test(sql)) throw Error('hidden-error');
    if (state.hang?.test(sql)) return new Promise(() => {});
    if (sql === 'SHOW GRANTS') return [(state.grants ?? ['GRANT SELECT, TRIGGER ON *.* TO sandbox']).map(grant => ({grant}))];
    if (state.page && sql.startsWith('SELECT')) {
      const [,size,offset] = sql.match(/LIMIT (\d+) OFFSET (\d+)/);
      return [state.page.slice(+offset, +offset + +size)];
    }
    if (sql.startsWith('START') || sql.endsWith('LIMIT 0')) return [[]];
    if (sql.includes('information_schema.TABLES')) return [[{engine:state.engine || 'InnoDB'}]];
    if (sql.includes('information_schema.TRIGGERS')) return [state.indirect ? [{}] : []];
    if (sql.startsWith('DESCRIBE')) return [columns];
    if (sql.startsWith('SHOW CREATE')) return [[{'Create Table':"CREATE TABLE `items` (`password` TEXT DEFAULT 'hidden-default')"}]];
    if (sql.startsWith('SHOW INDEX')) return [[{Key_name:'PRIMARY',Non_unique:0}]];
    if (sql === 'SHOW TABLES') return [[{Tables_in_sandbox:'items'}]];
    if (!pending) return [[{id:1,password:'hidden-value'}]];
    if (sql.startsWith('INSERT')) {
      const id = pending.length+1;
      pending.push({ id, name:params[0], password:params[1] });
      return [{affectedRows:1,insertId:id}];
    }
    const id = Number(params.at(-1));
    if (sql.startsWith('UPDATE')) pending.find(r=>r.id===id).name = state.corrupt ? 'corrupt' : params[0];
    else if (sql.startsWith('DELETE')) pending = pending.filter(r=>r.id!==id);
    else if (sql.startsWith('SELECT')) return [structuredClone(pending.filter(r=>params.includes(String(r.id))))];
    else throw Error('unexpected');
    return [{affectedRows:state.affected ?? 1}];
  }
  async function connect(options) {
    state.options = options;
    return { query:dispatch, execute:dispatch,
      async beginTransaction(){ log.push('begin'); pending = structuredClone(state.rows); },
      async commit(){ log.push('commit'); if (state.uncertain) throw Error('hidden-error'); state.rows = pending; },
      async rollback(){ log.push('rollback'); pending = undefined; }, destroy(){ log.push('close'); }, ...state.overrides };
  }
  state.connect = connect;
  state.call = async (op, body, ...extra) => {
    const args = ['mysql',op];
    if (typeof body === 'string') args.push('--table',body);
    else if (body !== undefined) {
      fs.writeFileSync(path.join(root,'input.json'), JSON.stringify(body));
      args.push('--input','input.json');
    }
    const r = await run([...args,...extra], root, connect);
    const audit = fs.readFileSync(path.join(root,r.evidence),'utf8');
    assert.doesNotMatch(audit, /hidden-|db\.invalid|"result"|"params"|"sql"/);
    assert.doesNotMatch(JSON.stringify(r), /hidden-/);
    assert.equal(JSON.parse(audit).status,r.status);
    return r;
  };
  return state;
}

test('simple query; join, grouping, parameter binding and pagination', async t => {
  const p = project(t);
  const simple = await p.call('query',{table:'items'});
  assert.equal(simple.result.rows[0].password,'[REDACTED]');
  const value = "x'; DROP TABLE items; --";
  const result = await p.call('query',{ table:'items',columns:['items.id',{fn:'COUNT',column:'*',as:'n'}],
    joins:[{table:'details',left:'items.id',right:'details.item_id'}],where:{'items.name':value},
    groupBy:['items.id'],orderBy:[{column:'n',direction:'DESC'}],limit:5,offset:10 });
  assert.equal(result.status,'SUCCEEDED');
  const query = p.log.find(x=>x.sql?.includes('JOIN'));
  assert.match(query.sql,/COUNT\(\*\).*INNER JOIN.*WHERE `items`.`name` = \? GROUP BY.*ORDER BY `n` DESC LIMIT 6 OFFSET 10/);
  assert.deepEqual(query.params,[value]);
  assert.equal(p.options.multipleStatements,false);
});

test('all metadata operations and literal masking', async t => {
  const p = project(t);
  for (const op of ['tables','describe','schema','indexes']) {
    const r = await p.call(op,op==='tables'?undefined:'items');
    assert.ok(r.result.rowCount);
  }
});

test('single and multiple inserts verified by generated key; audit excludes snapshots', async t => {
  const p = project(t);
  const r = await p.call('insert',insert);
  assert.equal(r.affectedRows,1);
  assert.equal(r.result.steps[0].after[0].password,'[REDACTED]');
  const b = await p.call('insert',{table:'items',rows:[{name:'two'},{name:'three'}],expected:2});
  assert.deepEqual(b.result.steps[0].identifiers,[{id:2},{id:3}]);
  assert.equal(p.rows.length,3);
});

test('atomic batch, locked keys, update/delete snapshots and commit', async t => {
  const p = project(t);
  p.rows = [{id:1,name:'old'},{id:2,name:'old'}];
  const r = await p.call('batch',{steps:[{op:'update',...update,expected:2},{op:'delete',...remove,expected:1}]});
  assert.equal(r.transaction,'COMMITTED');
  assert.equal(r.affectedRows,3);
  assert.equal(r.result.steps[0].before[0].name,'old');
  assert.equal(r.result.steps[1].before[0].name,'new');
  assert.deepEqual(p.rows,[{id:2,name:'new'}]);
  assert.deepEqual(p.log.filter(x=>typeof x==='string'),['begin','commit','close']);
});

test('rollback on later driver error, mismatched count, warning-like affected count or wrong readback',async t=>{
  for (const fault of [{fail:/^UPDATE/},{expected:2},{affected:0},{corrupt:true}]) {
    const p = Object.assign(project(t),fault);
    const r = await p.call('batch',{steps:[{op:'insert',...insert},{op:'update',...update,expected:fault.expected??1}]});
    assert.equal(r.transaction,'ROLLED_BACK');
    assert.equal(r.affectedRows,0);
    assert.deepEqual(p.rows,[]);
    assert.ok(!p.log.includes('commit'));
  }
});

test('reject unsafe and unexpected inputs before connect',async t=>{
  const p = project(t);
  for (const [op,body] of [ ['query',{sql:'SELECT 1; DELETE FROM items'}],['query',{table:'items/*x*/'}],
    ['query',{table:'items',columns:['SLEEP(1)']}],['query',{table:'items',limit:501}],['schema','db.items'],
    ['drop',remove],['truncate',remove],['insert',{...insert,table:'other'}],['delete',{...remove,allowFullTable:true}],
    ['batch',{steps:[{op:'insert',...insert},{op:'delete',table:'items'}]}],['update',{...update,values:{'x`#':1}}] ]) {
    assert.equal((await p.call(op,body)).status,'DENIED');
  }
  for (const where of [undefined,{},[],null,'1=1',{'1':1},{id:[]},{id:null},{id:{raw:'1=1'}}]) {
    for (const op of ['update','delete']) assert.equal((await p.call(op,{...(op==='update'?update:remove),where})).status,'DENIED');
  }
  assert.equal(p.options,undefined);
});

test('explicit local write policy, target pinning and input boundaries',async t=>{
  for (const config of [env.replace('market-admin-test',''),env.replace('true','false'),env.replace('3306','3307'),env.replace('items','*'),'']) {
    const p = project(t,config);
    assert.equal((await p.call('insert',insert)).status,'DENIED');
    assert.equal(p.options,undefined);
    assert.equal((await run(['mysql','query','--input','../outside.json'],p.root)).error,'INVALID_INPUT_FILE');
  }
});

test('cumulative limit and engine/side-effect guards roll back',async t=>{
  for(const fault of [{},{engine:'MyISAM'},{indirect:true}]) {
    const p = Object.assign(project(t,env.replace('AFFECTED=4','AFFECTED=2')),fault);
    p.rows=[{id:1},{id:2}];
    const r = await p.call('batch',{steps:[{op:'update',...update},{op:'delete',...remove}]});
    assert.ok(['ROW_LIMIT','INNODB_REQUIRED','INDIRECT_WRITE_DENIED'].includes(r.error));
    assert.equal(r.transaction,'ROLLED_BACK');
    assert.deepEqual(p.rows,[{id:1},{id:2}]);
  }
});

test('dry run validates policy but never connects',async t=>{
  const p = project(t);
  const r = await p.call('insert',insert,'--dry-run');
  assert.equal(r.affectedRows,0);
  assert.match(r.result.steps[0].templates[0],/VALUES \(\?, \?\)/);
  assert.equal((await p.call('delete',{table:'items'},'--dry-run')).status,'DENIED');
  assert.equal(p.options,undefined);
});

test('batch delete and immutable keys; sensitive aggregate aliases denied', async t => {
  const p = project(t);
  p.rows = [{id:1},{id:2}];
  const denied = await p.call('query',{table:'items',columns:[{fn:'MIN',column:'items.password',as:'n'}]});
  assert.equal(denied.error,'SENSITIVE_AGGREGATE');
  assert.equal((await p.call('update',{...update,values:{id:7}})).error,'PRIMARY_KEY_IMMUTABLE');
  const r = await p.call('delete',{table:'items',where:{id:[1,2]},expected:2});
  assert.equal(r.affectedRows,2);
  assert.deepEqual(p.rows,[]);
});

test('process URLs and permission switches cannot supply project configuration', async t => {
  const saved = { ...process.env };
  try {
    process.env.TEST_DATABASE_URL = process.env.DATABASE_URL = 'mysql://external.invalid/untrusted';
    process.env.DATA_MYSQL_WRITE = 'true';
    const p = project(t,env.replace('DATA_MYSQL_WRITE=true',''));
    assert.equal((await p.call('insert',insert)).error,'WRITE_DISABLED');
    assert.equal((await p.call('tables')).status,'SUCCEEDED');
    assert.equal(p.options.host,'db.invalid');
    assert.equal(p.options.database,'sandbox');
  } finally {
    for (const key of ['TEST_DATABASE_URL','DATABASE_URL','DATA_MYSQL_WRITE']) {
      if (saved[key] === undefined) delete process.env[key]; else process.env[key] = saved[key];
    }
  }
});

test('uncertain commit not reported as rollback or replayed',async t=>{
  const p = project(t); p.uncertain = true;
  const r = await p.call('insert',insert);
  assert.equal(r.transaction,'COMMIT_UNKNOWN');
  assert.equal(r.retryable,false);
  assert.equal(r.affectedRows,null);
  assert.deepEqual(p.log.filter(x=>typeof x==='string'),['begin','commit','close']);
});

test('R01 scoped or partial metadata visibility cannot authorize writes', async t => {
  for (const grants of [[], ['GRANT SELECT ON *.* TO x'], ['GRANT TRIGGER ON *.* TO x'],
    ['GRANT ALL PRIVILEGES ON `sandbox`.* TO x'], ['GRANT ALL PRIVILEGES ON *.* TO x','REVOKE SELECT ON `child`.* FROM x']]) {
    const p = project(t); p.grants = grants;
    assert.equal((await p.call('insert',insert)).error,'METADATA_VISIBILITY_REQUIRED');
    assert.ok(!p.log.includes('begin'));
  }
  const p = project(t); p.fail = /information_schema.TRIGGERS/;
  assert.equal((await p.call('insert',insert)).transaction,'ROLLED_BACK');
  assert.ok(!p.log.some(x=>x.sql?.startsWith('INSERT')));
});

test('R02 failed final audit retains committed or uncertain outcome and recovery evidence', async t => {
  for (const uncertain of [false,true]) {
    const p = project(t); p.uncertain = uncertain;
    fs.writeFileSync(path.join(p.root,'in.json'),JSON.stringify(insert));
    const r = await run(['mysql','insert','--input','in.json'],p.root,p.connect,()=>{throw Error('hidden-error');});
    const saved = JSON.parse(fs.readFileSync(path.join(p.root,r.recovery_evidence),'utf8'));
    assert.equal(r.audit_error,'AUDIT_WRITE_FAILED');
    assert.equal(r.transaction,uncertain?'COMMIT_UNKNOWN':'COMMITTED');
    assert.equal(r.affectedRows,uncertain?null:1);
    assert.equal(r.retryable,false);
    assert.equal(saved.operation_id,r.operation_id);
    assert.equal(saved.transaction,r.transaction);
    assert.equal(saved.execution_status,uncertain?'FAILED':'SUCCEEDED');
    assert.doesNotMatch(JSON.stringify(saved),/hidden-/);
    assert.equal(p.log.filter(x=>x==='commit').length,1);
  }
});

for (const phase of ['beginTransaction','commit','rollback','overall']) test(`R03 ${phase} deadline closes once`,async t=>{
  const p = project(t,env+'\n'+(phase==='overall'?'DATA_MYSQL_TOTAL_TIMEOUT_MS=100':'DATA_TIMEOUT_MS=100'));
  if (phase === 'overall') p.hang = /^INSERT/;
  else p.overrides = { [phase]: () => new Promise(()=>{}) };
  if (phase === 'rollback') p.fail = /^INSERT/;
  const r = await p.call('insert', insert);
  assert.equal(r.status,'FAILED');
  assert.equal(p.log.filter(x=>x==='close').length,1);
  assert.equal(r.rollback_error || r.error, {beginTransaction:'BEGIN_TIMEOUT',commit:'COMMIT_TIMEOUT',rollback:'ROLLBACK_TIMEOUT',overall:'TOTAL_TIMEOUT'}[phase]);
  if (phase==='commit') { assert.equal(r.transaction,'COMMIT_UNKNOWN'); assert.equal(r.retryable,false); assert.ok(!p.log.includes('rollback')); }
  if (['rollback','overall'].includes(phase)) assert.equal(r.transaction,'ROLLBACK_UNKNOWN');
});

for (const [label,n,offset,count,more] of [['first',5,0,2,true],['middle',5,2,2,true],['last',5,4,1,false],['exact',4,2,2,false],['empty',4,4,0,false]]) {
  test('R04 page '+label,async t=>{
    const p = project(t); p.page = Array.from({length:n},(_,id)=>({id}));
    const {result} = await p.call('query',{table:'items',limit:2,offset});
    assert.equal(result.rowCount,count); assert.equal(result.truncated,more);
    assert.deepEqual(result.rows,p.page.slice(offset,offset+2));
  });
}

test('R05 masks expressions, structured values, binary and encoded content',async t=>{
  const p = project(t);
  p.overrides = {query:async ({sql})=>[sql.startsWith('SHOW INDEX')?[{Expression:'hidden-expression',INDEX_COMMENT:'hidden-comment',Key_name:'PRIMARY'}]:[]]};
  assert.deepEqual((await p.call('indexes','items')).result.rows,[{Key_name:'PRIMARY'}]);
  p.overrides = {};
  p.page = [{nested:[{api_key:'hidden-key',ok:1}],json:'{"\\u0070assword":"hidden-json"}',bin:Buffer.from('hidden-bin'),
    url:'%7B%22token%22%3Ahidden-url%7D',encoded:Buffer.from('{"secret":"hidden"}').toString('base64'),
    payload:{'ｐａｓｓｗｏｒｄ':'hidden-unicode', 'to\u200bken':'hidden-zero'}}];
  const row = (await p.call('query',{table:'items'})).result.rows[0];
  assert.equal(row.nested[0].ok,1);
  for (const value of [row.nested[0].api_key,row.bin,row.json,row.url,row.encoded,...Object.values(row.payload)]) assert.equal(value,'[REDACTED]');
});
