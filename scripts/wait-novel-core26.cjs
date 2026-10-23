const fs=require('node:fs');
const {readDocument}=require('../tools/common');
const {queryReadOnly}=require('../tools/database');
require('../tools/integrations/tapd').loadEnvFile();
const root='.test-workbench/experiments/client-paid-novel/core-26-20261016';
async function waitForCreation({timeoutMs=5*60*1000,intervalMs=15000}={}) {
 const batches=readDocument(root+'/scenarios.json').map(k=>readDocument(root+'/'+k+'/state.json').submit_response?.data?.results?.[0]?.batchId).filter(Boolean);
 const start=Date.now();
 while(true){
  const {rows}=await queryReadOnly({sql:'SELECT j.batch_id,j.build_status,j.include_project_num,p.id,p.media_project_id,p.sync_status FROM ad_tt_uni_project_job j LEFT JOIN ad_tt_uni_project p ON p.batch_id=j.batch_id WHERE j.batch_id IN ('+batches.map(()=>'?').join(',')+')',params:batches});
  const pending=batches.filter(batch=>{const group=rows.filter(r=>r.batch_id===batch);if(!group.length)return true;if(group.some(r=>Number(r.build_status)===3))return false;const projects=group.filter(r=>r.id);return projects.length<Number(group[0].include_project_num)||projects.some(r=>!['30','40'].includes(String(r.sync_status)));});
  const snapshot={at:new Date().toISOString(),elapsed_ms:Date.now()-start,pending,rows};
  fs.appendFileSync(root+'/creation-wait-history.jsonl',JSON.stringify(snapshot)+'\n');
  console.log(JSON.stringify({stage:'等待创建终态',elapsed_ms:snapshot.elapsed_ms,pending}));
  if(!pending.length)return snapshot;
  if(Date.now()-start>=timeoutMs){fs.writeFileSync(root+'/creation-wait-timeout.json',JSON.stringify(snapshot,null,2));throw Error('CREATION_WAIT_TIMEOUT: 创建尚未完成，停止后续配置校验；记录为等待超时，不判配置失败。');}
  await new Promise(resolve=>setTimeout(resolve,intervalMs));
 }
}
module.exports={waitForCreation};
if(require.main===module)waitForCreation().catch(e=>{console.error(e.message);process.exitCode=1;});
