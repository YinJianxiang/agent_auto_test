const fs=require('node:fs'),path=require('node:path'),http=require('node:http');
const root=path.resolve(__dirname,'..');process.chdir(root);
const {writeDocument,sha256File}=require('../tools/common');
const {createTestTask}=require('../tools/test-task-state');
const {createRun}=require('../tools/run-state');
const {executeRun}=require('../tools/playwright-runner');
async function main(){
 const server=http.createServer((req,res)=>{res.setHeader('Content-Type','text/html; charset=utf-8');res.end('<!doctype html><title>Harness Demo</title><h1>Harness demo ready</h1>');});
 await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
 try{
 const id=`DEMO-${Date.now()}-${process.pid}`,ref=`cases/executable/${id}.json`;
 writeDocument(path.join(root,ref),{schema_version:1,cases:[{case_id:'DEMO-001',title:'Local browser smoke test',steps:['Open local demo','Verify heading'],expected:'Harness demo ready',actions:[{action:'goto',url:`http://127.0.0.1:${server.address().port}/`},{action:'expect-text',selector:'h1',text:'Harness demo ready',screenshot:true}]}]});
 const task=createTestTask({schema_version:1,test_task_id:id,title:'Portable harness demo',status:'planned',case_source:{kind:'file',ref,revision:`sha256:${sha256File(path.join(root,ref))}`},selection:{mode:'all',case_ids:[]},environment_ref:'local-demo',actors:{primary:{account_profile:'anonymous'}},execution_policy:{default:'read-only',allowed:[],forbidden:['direct-db-write','production-publish']},data_refs:[]});
 const run=createRun({taskFile:task.file,kind:'initial'});
 const result=await executeRun({runFile:run.file,dryRun:process.argv.includes('--dry-run')});
 const report=result.dry_run?null:require('../tools/run-report').writeRunReport(run.file);
 console.log(JSON.stringify({run_file:run.file,report_file:report,result},null,2));
 if(!result.dry_run&&result.summary?.outcome!=='PASS')process.exitCode=1;
 }finally{await new Promise(resolve=>server.close(resolve));}
}
main().catch(e=>{console.error(e.stack);process.exitCode=1;});
