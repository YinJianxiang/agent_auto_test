'use strict';
const fs=require('fs'),path=require('path'),assert=require('assert/strict');
const{readDocument,writeDocument,sha256File}=require('../tools/common');
(async()=>{
const dir='docs/requirements/top-drama-1166882899001025662',file='cases/bound/top-drama-1166882899001025662/current.json';
const current=readDocument(file),results=readDocument(dir+'/execution-results.json'),assessment=readDocument(dir+'/execution-assessment.json');
const ids=['TOPDRAMA-FILTER-DATE','TOPDRAMA-FILTER-GOAL','TOPDRAMA-ACCOUNT-DUPLICATES'];
const before=JSON.stringify(current.cases.filter(c=>!ids.includes(c.case_id))),beforeDetails=JSON.stringify(results.details.filter(c=>!ids.includes(c.case_id)));
const cleanup=readDocument(dir+'/cleanup-verification.json');
require('../tools/integrations/tapd').loadEnvFile();process.env.PLAYWRIGHT_STORAGE_STATE_PRIMARY=path.resolve('.test-workbench/experiments/top-drama/auth.json');
for(const id of ids){
 const c=structuredClone(current.cases.find(c=>c.case_id===id)),detail=results.details.find(d=>d.case_id===id);
 assert(c.actions.length>0,id);const oldRun=readDocument(detail.run_file),oldTask=readDocument('.test-workbench/tasks/'+oldRun.test_task_id+'/task.yaml');
 const frozen='cases/bound/top-drama-1166882899001025662/retry-'+id+'-'+Date.now()+'.json';
 writeDocument(frozen,{schema_version:1,metadata:{requirement_id:'1166882899001025662',requirement_contract:c.metadata.requirement_contract},cases:[c]});
 const task=require('../tools/test-task-state').createTestTask({schema_version:1,test_task_id:'TOP-DRAMA-RETRY-'+id+'-'+Date.now(),title:'单独重跑：'+c.title,status:'planned',case_source:{kind:'file',ref:frozen,revision:'sha256:'+sha256File(frozen)},selection:{mode:'all'},environment_ref:oldTask.environment_ref,actors:oldTask.actors,execution_policy:oldTask.execution_policy,data_refs:oldTask.data_refs||[],data_fixtures:oldTask.data_fixtures});
 const run=require('../tools/run-state').createRun({taskFile:task.file});console.log(JSON.stringify({started:id,run_file:run.file}));
 await require('../tools/playwright-runner').executeRun({runFile:run.file});require('../tools/run-report').writeRunReport(run.file);
 const actual=readDocument(run.file),attempt=actual.results[id].attempts.at(-1);assert.equal(actual.data_fixtures?.status,'cleaned','Fixture cleanup');
 const business=require('../tools/business-verification').assessCase(c,attempt,{run:actual,sourceVerified:true});
 const status=attempt.outcome==='FAIL'?'failed':attempt.outcome==='ERROR'?'error':business.status==='passed'?'passed':'partial';
 const reason=status==='passed'?'按当前确认规则重跑通过':attempt.actual?.message?.split('\n')[0]||business.reason;
 assessment.assessments[id]={status:['failed','error'].includes(status)?'not-evaluated':status,run_file:run.file,reason,scope:c.metadata.binding_scope,execution_outcome:attempt.outcome};
 Object.assign(detail,{status,reason,execution_outcome:attempt.outcome,attempt_message:reason,run_file:run.file,frozen_source:frozen,source_verified:true,business,failed_step:attempt.actual?.failed_step});
 c.metadata.execution_assessment={status,run_file:run.file,frozen_source:frozen};current.cases[current.cases.findIndex(x=>x.case_id===id)]=c;
 results.history.push({run_file:run.file,status:actual.status,summary:actual.summary,cleanup_status:actual.data_fixtures.status});
 const manifest=readDocument(actual.data_fixtures.manifest),db=await require('mysql2/promise').createConnection(require('../tools/database').mysqlConnectionOptions(readDocument('environments/top-drama-test.json')));
 try{const[rows]=await db.query('SELECT COUNT(*) n FROM ad_advertiser_dash_base_metrics_v2_day WHERE dept_name=?',[manifest.lease]);assert.equal(Number(rows[0].n),0);}finally{await db.end();}
 cleanup.leases.push(manifest.lease);cleanup.run_count++;cleanup.verified_at=new Date().toISOString();
 results.counts=results.details.reduce((a,d)=>(a[d.status]=(a[d.status]||0)+1,a),{});current.metadata.execution_summary=results.counts;
 assert.equal(JSON.stringify(current.cases.filter(c=>!ids.includes(c.case_id))),before);assert.equal(JSON.stringify(results.details.filter(c=>!ids.includes(c.case_id))),beforeDetails);
 writeDocument(file,current);writeDocument(dir+'/execution-results.json',results);writeDocument(dir+'/execution-assessment.json',assessment);writeDocument(dir+'/cleanup-verification.json',cleanup);
 console.log(JSON.stringify({completed:id,status,outcome:attempt.outcome,reason,cleanup:0}));
}
fs.writeFileSync(file+'.table.md',require('../tools/case-table').renderTable(current,file,'sha256:'+sha256File(file)));
let md=fs.readFileSync(dir+'/execution.md','utf8');md=md.split('\n').map(l=>{const d=results.details.find(d=>ids.includes(d.case_id)&&l.startsWith('| '+d.case_id+' |'));return d?'| '+d.case_id+' | '+d.title+' | '+d.status+' | '+d.reason+' |':l;}).join('\n');md+='\n三条指定用例按当前规则重跑，其他41条保持原样。当前汇总：'+JSON.stringify(results.counts)+'。\n';fs.writeFileSync(dir+'/execution.md',md);
const output='.test-workbench/allure/top-drama-retry-three-'+Date.now();require('../tools/allure-report').exportAssessment(dir+'/execution-assessment.json',path.resolve(output+'/results'));
for(const name of fs.readdirSync(output+'/results').filter(n=>n.endsWith('-result.json'))){const r=readDocument(output+'/results/'+name);if(r.name.startsWith('TOPDRAMA-AI-')){r.statusDetails.message='测试环境不能使用AI功能，按用户要求跳过，不执行';r.description=r.statusDetails.message;r.labels=r.labels.map(l=>['subSuite','tag'].includes(l.name)?{...l,value:'测试环境不能使用，跳过'}:l);writeDocument(output+'/results/'+name,r);}}
writeDocument(dir+'/report-location.json',{results:output+'/results',report:output+'/report',port:5059});console.log(JSON.stringify({counts:results.counts,other_cases_unchanged:41,report:output+'/report'}));
})().catch(e=>{console.error(e.stack||e.message);process.exitCode=1});
