'use strict';
const fs=require('node:fs');
const path=require('node:path');
const {randomUUID}=require('node:crypto');
const {load}=require('../data/config');
const session=require('../market-session');
const route='cmd/doMethod/CLIENTREFRESHPREROI/com.dz.market.schedule.ClientPreRoiRefreshSchedule%23run';
async function submit(request,url) {
  const response=await request.get(url,{maxRedirects:0,maxRetries:0,timeout:30000});
  let body=(await response.text()).trim();
  if(body.startsWith('"')) body=JSON.parse(body);
  const trace=typeof body==='string' && /^OK,TraceId:([A-Za-z0-9_.:-]{1,256})$/.exec(body.trim());
  if(response.status()!==200 || !trace || !trace[1].includes('CLIENTREFRESHPREROI')) throw Error('SUBMISSION_UNKNOWN');
  return trace[1];
}
async function refresh() {
  const root=path.resolve(__dirname,'../..');
  const {env}=load(root);
  if(env.DATA_ENVIRONMENT!=='market-admin-test') throw Error('ENVIRONMENT_DENIED');
  const {admin}=session.marketUrls(env.MARKET_ADMIN_BASE_URL);
  const id=randomUUID(),evidence=`.test-workbench/data/audit/${id}.refresh.jsonl`,file=path.join(root,evidence);
  fs.mkdirSync(path.dirname(file),{recursive:true});
  const record={operation_id:id,operation:'CLIENTREFRESHPREROI',scope:'today-all-eligible',retryable:false,evidence};
  function save(status) {
    record.status=status;
    fs.appendFileSync(file,JSON.stringify({...record,time:new Date().toISOString()})+'\n',{mode:0o600,flush:true});
  }
  save('LOGIN');
  const browser=await session.chromium.launch({headless:true});
  try {
    const {page}=await session.internal(browser,env);
    save('SUBMISSION_UNKNOWN');
    record.trace_id=await submit(page.request,new URL(route,admin).href);
    save('SUBMITTED_NOT_VERIFIED');
  } catch {
    if(record.status==='LOGIN') save('LOGIN_FAILED');
    else if(record.trace_id) record.audit_error='AUDIT_WRITE_FAILED';
  } finally { await browser.close().catch(()=>{}); }
  return record;
}
module.exports={refresh,submit};
if(require.main===module) {
  if(process.argv.length!==3 || process.argv[2]!=='--execute') {
    console.log(JSON.stringify({operation:'CLIENTREFRESHPREROI',scope:'today-all-eligible',status:'PREVIEW'}));
  } else refresh().then(r=>{console.log(JSON.stringify(r));if(r.status!=='SUBMITTED_NOT_VERIFIED'||r.audit_error)process.exitCode=2;})
    .catch(()=>{console.log(JSON.stringify({status:'FAILED',retryable:false}));process.exitCode=2;});
}
