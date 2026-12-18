'use strict';
const {randomUUID,createHash}=require('node:crypto');
const fs=require('node:fs');
const path=require('node:path');
const {operate}=require('./session');
const {check,quote}=require('./mysql-plan');
const {secretKey}=require('./mysql-redact');
const {load,targets}=require('./config');
const root=path.resolve(__dirname,'../..');
const directory=path.join(root,'.test-workbench','data','leases');
function binding() {
  const node=targets('mysql',load(root).env).nodes?.[0];
  check(node,'MYSQL_CONFIG_MISSING');
  return createHash('sha256').update(JSON.stringify([node.host,node.port,node.database,node.user])).digest('hex');
}
function validate(steps) {
  check(Array.isArray(steps) && steps.length>0,'EMPTY_LEASE');
  return steps.map(({table,identity})=>{
    quote(table);
    check(identity && Object.keys(identity).length>0,'IDENTITY_REQUIRED');
    for(const [key,v] of Object.entries(identity)) {
      quote(key);
      check(!secretKey(key) && (Number.isSafeInteger(v) || typeof v==='string' && v.trim() && v.length<=128),'INVALID_IDENTITY');
    }
    return {table,identity:{...identity}};
  });
}
// Only new, uniquely identified rows are leased. Never compensate an arbitrary UPDATE/DELETE.
async function withOwnedRows(rows,work,{call=operate,dir=directory,target=binding}={}) {
  const identities=validate(rows),id=randomUUID(),file=path.join(dir,id+'.json');
  const manifest={version:1,id,target:target(),identities,status:'INTENT',operations:[]};
  const steps=rows.map(({table,row,identity})=>{
    check(Object.entries(identity).every(([k,v])=>row[k]===v),'IDENTITY_MISMATCH');
    return {op:'insert',table,identity,rows:[row],expected:1};
  });
  fs.mkdirSync(dir,{recursive:true});
  function save(status) {
    manifest.status=status;
    const temp=file+'.'+randomUUID();
    fs.writeFileSync(temp,JSON.stringify(manifest),{flag:'wx',mode:0o600,flush:true});
    fs.renameSync(temp,file);
  }
  save('INTENT');
  const prepared=await call('mysql','batch',{steps},{purpose:'prepare'});
  manifest.operations.push(prepared.operation_id);
  if(prepared.status!=='SUCCEEDED' || prepared.transaction!=='COMMITTED') {
    save(prepared.transaction==='ROLLED_BACK'?'ROLLED_BACK':prepared.status==='DENIED'?'DENIED':'RECONCILE');
    throw Error('PREPARE_NOT_VERIFIED');
  }
  // Require every column of the key actually used by the writer, not merely a caller label.
  const verified=prepared.result?.steps;
  if(verified?.length!==steps.length || !verified.every((s,i)=>s.verified && s.primaryKey.length && s.primaryKey.every(k=>
    Object.hasOwn(identities[i].identity,k) && String(s.identifiers[0][k])===String(identities[i].identity[k])))) {
    save('RECONCILE'); throw Error('OWNERSHIP_NOT_VERIFIED');
  }
  save('ACTIVE');
  try { return await work({id,file}); }
  finally {
    check(target()===manifest.target,'TARGET_CHANGED');
    save('CLEANING');
    const cleanup=await call('mysql','batch',{steps:[...identities].reverse().map(({table,identity})=>
      ({op:'delete',table,where:identity,expected:1}))},{purpose:'cleanup'});
    manifest.operations.push(cleanup.operation_id);
    if(cleanup.status!=='SUCCEEDED' || cleanup.transaction!=='COMMITTED') {
      save('RECONCILE');throw Error('CLEANUP_NOT_VERIFIED');
    }
    for(const {table,identity} of identities) {
      const read=await call('mysql','query',{table,where:identity,columns:Object.keys(identity),limit:1},{purpose:'verify'});
      manifest.operations.push(read.operation_id);
      if(read.status!=='SUCCEEDED' || read.result.rowCount!==0) { save('RECONCILE');throw Error('CLEANUP_NOT_VERIFIED'); }
    }
    save('CLEANED');
  }
}
module.exports={withOwnedRows};
