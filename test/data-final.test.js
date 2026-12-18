'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),net=require('node:net');
const {run}=require('../tools/data-cli');
const {mysqlOptions,redisOptions}=require('../tools/data/clients');
const {redact}=require('../tools/data/mysql-redact');
const {withOwnedRows}=require('../tools/data/owned-rows');
function project(t) {
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'project-data-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));return root;
}
test('project-only missing configuration reports repair fields and never suggests changing privileges',async t=>{
  const root=project(t);
  assert.match((await run(['health','mysql'],root)).hint,/\.env\.example/);
  fs.writeFileSync(path.join(root,'.env'),'TEST_DB_USER=sample\nDATA_ENVIRONMENT=market-admin-test');
  const health=await run(['health','mysql'],root);
  assert.equal(health.checks.length,1);
  assert.deepEqual(health.checks[0].missing,['TEST_DB_HOST','TEST_DB_NAME']);
  const reply=await run(['mysql','tables'],root);
  assert.deepEqual(reply.missing,health.checks[0].missing);assert.match(reply.hint,/TEST_DATABASE_URL/);
  assert.doesNotMatch(JSON.stringify(reply),/sample|WRITE=true/);
});
test('shared driver defaults prevent multi-statement, local file, reconnection and write replay',()=>{
  const m=mysqlOptions({multipleStatements:true,flags:['LOCAL_FILES']});
  assert.equal(m.multipleStatements,false);assert.ok(m.flags.includes('-LOCAL_FILES'));
  const r=redisOptions({enableOfflineQueue:true,db:9},200);
  assert.equal(r.db,0);assert.equal(r.retryStrategy(),null);assert.equal(r.enableOfflineQueue,false);
  assert.equal(r.maxRetriesPerRequest,0);assert.equal(r.autoResendUnfulfilledCommands,false);
});
test('MySQL connection refused, simulated authentication failure and stalled handshake produce bounded safe diagnostics',async t=>{
  const root=project(t);let rejectLogin=true;
  const server=net.createServer(socket=>{
    socket.on('error',()=>{});
    if(!rejectLogin)return;
    // MySQL initial ERR packet, no login packet or real credentials needed.
    const packet=Buffer.concat([Buffer.from([255,21,4]),Buffer.from('#28000access denied private-value')]);
    socket.end(Buffer.concat([Buffer.from([packet.length,0,0,0]),packet]));
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(()=>server.close());
  fs.writeFileSync(path.join(root,'.env'),`DB_HOST=127.0.0.1\nDB_PORT=${server.address().port}\nDB_NAME=sample\nDB_USER=fake\nDATA_TIMEOUT_MS=350`);
  async function probe(code){const r=await run(['health','mysql'],root);assert.equal(r.checks[0].nodes[0].error,code);assert.doesNotMatch(JSON.stringify(r),/private-value|127\.0\.0\.1/);}
  await probe('ACCESS_DENIED');rejectLogin=false;await probe('TIMEOUT');server.close();await probe('ECONNREFUSED');
});
test('redaction covers opaque connection strings in unrelated columns, nested fields and encoded values',()=>{
  for(const v of ['mysql://u:private@server/db','jdbc:mysql://private/db','rediss://u:private@host','pwd=private','redis://private']) {
    assert.deepEqual(redact({a:[v],password:'private'}),{a:['[REDACTED]'],password:'[REDACTED]'});
  }
});
test('uncertain cleanup preserves lease for reconciliation without reissuing delete',async t=>{
  const dir=project(t),calls=[];
  const call=async(p,op,input,o)=>{calls.push(o.purpose);return o.purpose==='prepare'?
    {status:'SUCCEEDED',transaction:'COMMITTED',operation_id:'create',result:{steps:[{verified:true,primaryKey:['id'],identifiers:[{id:2}]}]}}:
    {status:'FAILED',transaction:'COMMIT_UNKNOWN',operation_id:'cleanup'};};
  await assert.rejects(withOwnedRows([{table:'items',row:{id:2},identity:{id:2}}],async()=>{}, {dir,target:()=>1,call}),/CLEANUP_NOT_VERIFIED/);
  assert.deepEqual(calls,['prepare','cleanup']);const m=JSON.parse(fs.readFileSync(path.join(dir,fs.readdirSync(dir)[0])));
  assert.equal(m.status,'RECONCILE');assert.deepEqual(m.operations,['create','cleanup']);
});
