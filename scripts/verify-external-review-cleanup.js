'use strict';
const fs=require('node:fs'),path=require('node:path');
const {readDocument,writeDocument}=require('../tools/common');
const {EXTERNAL,verifyManifest,count}=require('./project-data');
(async()=>{
  const groups=new Map(),runs=[];
  for(const name of fs.readdirSync('.test-workbench/runs')){
    const file='.test-workbench/runs/'+name+'/run.yaml';
    if(!fs.existsSync(file))continue;
    const r=readDocument(file);
    if(!r.test_task_id.startsWith('EXTERNAL-REVIEW-')) continue;
    if(r.environment_ref!==EXTERNAL)throw Error('Unexpected review environment');
    if(r.status==='running')throw Error('Run active: '+name);
    if(r.data_fixtures&&r.data_fixtures.status!=='cleaned')throw Error('Cleanup incomplete: '+name);
    runs.push({id:name,status:r.status,cleanup:r.data_fixtures?.status||'not-created'});
    const dir=path.dirname(file)+'/data-fixtures';
    if(fs.existsSync(dir))for(const f of fs.readdirSync(dir).filter(f=>f.endsWith('.json'))){
      const m=readDocument(dir+'/'+f),lease=verifyManifest(EXTERNAL,m);
      for(const t of m.tables){
        const key=t.table+'.'+t.lease_column;
        if(!groups.has(key))groups.set(key,{table:t.table,column:t.lease_column,leases:new Set()});
        groups.get(key).leases.add(lease);
      }
    }
  }
  if(!groups.size)throw Error('No fixture manifests to verify');
  const details=[];
  for(const g of groups.values())details.push({table:g.table,column:g.column,leases:g.leases.size,residual_rows:await count(EXTERNAL,g.table,g.column,g.leases)});
  const total=details.reduce((n,d)=>n+d.residual_rows,0);
  writeDocument('docs/requirements/external-material-review-20261014/cleanup-verification.json',{verified_at:new Date().toISOString(),residual_rows:total,runs,details});
  if(total)throw Error('Residual test rows: '+total);
  console.log(JSON.stringify({runs:runs.length,groups:details.length,residual_rows:0}));
})().catch(e=>{console.error(e.message);process.exitCode=1});
