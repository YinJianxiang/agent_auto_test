'use strict';
const fs=require('fs'),path=require('path'),assert=require('assert/strict');
const{readDocument,writeDocument,sha256File}=require('../tools/common');
(async()=>{
const dir='docs/requirements/top-drama-1166882899001025662',file='cases/bound/top-drama-1166882899001025662/current.json',current=readDocument(file),results=readDocument(dir+'/execution-results.json'),assessment=readDocument(dir+'/execution-assessment.json');
const ids=current.cases.filter(c=>c.case_id.startsWith('TOPDRAMA-FILTER-')||/^TOPDRAMA-TYPE-[1-6]$/.test(c.case_id)||c.case_id==='TOPDRAMA-COMBINED').map(c=>c.case_id).filter(id=>!process.argv.includes('--ui-gap-only')||['TOPDRAMA-FILTER-BEFORE-TOP','TOPDRAMA-COMBINED'].includes(id));
const before=JSON.stringify(current.cases.filter(c=>!ids.includes(c.case_id))),beforeResults=JSON.stringify(results.details.filter(c=>!ids.includes(c.case_id)));
const ctx=readDocument('.test-workbench/experiments/top-drama/context.json'),strategy=readDocument('.test-workbench/experiments/top-drama/strategy-context.json'),dict=readDocument('.test-workbench/experiments/top-drama/page.json').calls.find(c=>c.path.endsWith('/2108')).data.data;
const lines=['xmtplay','cpsvideomf','cpsdy','cpsdyfree'],forms=['R1','智擎版','R3','R1'],owners=dict.agentUserNameList.slice(0,3),depts=dict.deptLeaderList.slice(0,3).map(x=>x.code),typeNames={1:'分销真人剧',2:'自制真人剧',3:'引入真人剧',7:'自制漫剧',5:'分销漫剧',8:'引入漫剧'};
const rows=[];
for(let day=0;day<2;day++)for(let i=0;i<12;i++)for(let j=0;j<4;j++){
 const weight=i<2?[1,1,2,2][j]:1,consume=(12-i)*100*(day+1)*weight,income=consume*(j*30+(i%3)*3+day)/100;
 rows.push({cdate:'2026-10-0'+(day+1),channel_code:'${FIXTURE:row}',account:'${FIXTURE:lease}-'+i+'-'+[0,1,0,2][j],book_id:ctx.books[i],drama_type:ctx.types[i%6],pline_form:lines[j],agent_user_name:owners[(i+j)%3],dept_leader:depts[(i+2*j)%3],ad_form:forms[j],delivery_way:j%2?'自动订阅':'常规投放',bid_type:i%2?'最大转化投放':'稳定成本',bid_strategy_id:i%2?strategy.max_id:strategy.stable_id,plan_num:i+j+1,n_plan_num:10*weight,n_valid_plan_num:(j*3+i%2)*weight,consume,n_total_income:income,n_recharge_discount:j%2?0:income,micro_game_0d_ltv:j%2?income:0});
}
const fixtures=[{id:'metrics',table:'day',rows,checks:[{sql:'SELECT cdate FROM ad_advertiser_dash_base_metrics_v2_day WHERE cdate IN (?,?) AND (dept_name IS NULL OR dept_name<>?) LIMIT 1',params:['2026-10-01','2026-10-02','${FIXTURE:lease}'],rowCount:0}]}];
const decision=dir+'/filter-metrics-decision-'+Date.now()+'.md';fs.writeFileSync(decision,'# 筛选后全部数值指标验证\n\n用户要求：把筛选结果用例重新验证，补充其他显示指标，检查计算错误。\n\n仅验证报表层：总消耗=sum(consume)，ROI=sum(n_total_income)/sum(consume)，在投广告数=sum(plan_num)，账户数按短剧COUNT(DISTINCT account)，新建广告数=sum(n_plan_num)，新建有效率=sum(n_valid_plan_num)/sum(n_plan_num)。筛选先作用于样本行，再按短剧汇总和消耗取TOP10；来源不追溯，AI不执行。日期按单日，投放方式支持多选合集。\n');
const oracle=q=>{
 const filtered=rows.filter(r=>r.cdate===q.date&&(!q.plineFormList?.length||q.plineFormList.includes(r.pline_form))&&(!q.adFormList?.length||q.adFormList.includes(r.ad_form))&&(!q.deliveryWayList?.length||q.deliveryWayList.includes(r.delivery_way))&&(!q.bookIdList?.length||q.bookIdList.map(String).includes(r.book_id))&&(!q.dramaTypeList?.length||q.dramaTypeList.map(Number).includes(r.drama_type))&&(!q.deptLeaderList?.length||q.deptLeaderList.includes(r.dept_leader))&&(!q.agentUserName||q.agentUserName.split(',').includes(r.agent_user_name))&&(!q.optimizeGoalList?.length||q.optimizeGoalList.includes(r.bid_type==='最大转化投放'?'最大转化':'稳定成本')));
 const groups=new Map();for(const r of filtered){let g=groups.get(r.book_id);if(!g){g={bookId:r.book_id,consume:0,totalIncome:0,planNum:0,nPlanNum:0,valid:0,accounts:new Set(),type:r.drama_type};groups.set(r.book_id,g);}g.consume+=r.consume;g.totalIncome+=r.n_total_income;g.planNum+=r.plan_num;g.nPlanNum+=r.n_plan_num;g.valid+=r.n_valid_plan_num;g.accounts.add(r.account);}
 return [...groups.values()].sort((a,b)=>b.consume-a.consume).slice(0,10).map(g=>({...g,activeAccountNum:g.accounts.size,roi:Number((g.totalIncome/g.consume*100).toFixed(2)),nValidPlanRate:Number((g.valid/g.nPlanNum*100).toFixed(2))}));
};
const apiRows=gs=>gs.map(g=>Object.fromEntries(['bookId','consume','totalIncome','roi','planNum','activeAccountNum','nPlanNum','nValidPlanRate'].map(k=>[k,g[k]])));
const uiRows=(gs,old)=>gs.map(g=>({'短剧id':g.bookId,...(old?.[0]?.['短剧类型']?{'短剧类型':typeNames[g.type]}:{}),'总消耗':g.consume,'今日累计ROI':g.roi.toFixed(1)+'%','在投广告数':g.planNum,'在投账户数':g.activeAccountNum,'新建广告数':g.nPlanNum,'新建有效率':g.nValidPlanRate.toFixed(1)+'%'}));
const cases=ids.map(id=>structuredClone(current.cases.find(c=>c.case_id===id)));
const rules=cases.map(c=>({id:c.metadata.rule_ids[0],module:c.module,expected:c.expected+'；筛选后逐剧核对消耗、ROI、在投广告数、去重账户数、新建数及新建有效率',preconditions:['独立隔离报表样本已准备'],inputs:['12剧×4业务线×2日，含跨方式重复账户，按筛选行独立计算全部指标'],uncertainties:[],evidence_refs:[{file:dir+'/requirement.md',line:17,quote:'新建有效广告数/新建广告数'},{file:decision,line:3,quote:'用户要求：把筛选结果用例重新验证，补充其他显示指标，检查计算错误。'}],review:{status:'confirmed',reviewer:'Codex',reason:'沿用用户确认筛选规则并补齐报表层数值检查'}}));
const contract=require('../tools/requirement-contract').compileRequirementContract({complete:false,scope:'筛选后报表显示指标计算验证',rules});
const expectations=[];
for(const c of cases){
 if(['TOPDRAMA-FILTER-BEFORE-TOP','TOPDRAMA-COMBINED'].includes(c.case_id)){
  const api=structuredClone(c.actions.find(a=>a.action==='api-request')),table='.monitor-board-page .top-drama-card .el-table:visible';
  const close={action:'click',selector:'.monitor-board-page .filter-section-title'},choose=(placeholder,labels)=>[{action:'press',selector:'input[placeholder="'+placeholder+'"]:visible',key:'ArrowDown'},...labels.map(label=>({action:'click',selector:{role:'option',name:label,exact:true}})),close];
  const date={action:'set-date-range',mode:'calendar',value:['2026-10-01','2026-10-01'],selector:{start_css:'.monitor-board-page input[placeholder="开始日期"]:visible',end_css:'.monitor-board-page input[placeholder="结束日期"]:visible'}};
  let select=[];
  if(c.case_id==='TOPDRAMA-FILTER-BEFORE-TOP'){
   api.json.bookIdList=[];api.json.dramaTypeList=[8];select=choose('请选择短剧类型',['引入漫剧']);
   c.expected='先筛选引入漫剧再取TOP10：包括全局第12名短剧，不得先截取全局TOP10再筛选';
  }else{
   select=[{action:'press',selector:'.filter-item:has(.el-form-item__label:text-is("业务线")) input',key:'ArrowDown'},...lines.slice(1).map(code=>({action:'click',selector:{role:'option',name:dict.plineFormList.find(x=>x.code===code).name,exact:true}})),close,...choose('请选择短剧类型',['分销真人剧']),...choose('请选择投放部门',[dict.deptLeaderList[0].name])];
  }
  c.actions=[...c.actions.slice(0,5),date,...select,{action:'click',selector:'.monitor-board-page button:has-text("查询")',response_path_suffix:'/adminNew/api/2122',request_fields:['date','dramaTypeList','plineFormList','deptLeaderList']},{action:'expect-count',selector:'.monitor-board-page .el-loading-mask:visible',value:0,timeout:15000},{action:'expect-table-records',selector:table,adapter:'element-ui',keyColumns:['短剧id'],records:[{'短剧id':'placeholder'}]},api,{action:'screenshot'}];
 }
 let firstUI=true;
 for(let i=0;i<c.actions.length;i++){
  const a=c.actions[i];if(a.action==='api-request'&&a.expect?.records){const g=oracle(a.json);assert(g.length,c.case_id);a.expect.records.rows=apiRows(g);expectations.push({case_id:c.case_id,channel:'api',query:a.json,expected:apiRows(g)});}
  if(a.action==='expect-table-records'){
   let query=c.actions.slice(i+1).find(x=>x.action==='api-request')?.json;
   if(c.case_id==='TOPDRAMA-FILTER-BUSINESS'&&firstUI)query={date:'2026-10-01',plineFormList:lines};
   assert(query,'Missing query for '+c.case_id);const g=oracle(query);a.records=uiRows(g,a.records);firstUI=false;expectations.push({case_id:c.case_id,channel:'ui',query,expected:a.records});
  }
 }
 c.expected=rules.find(r=>r.id===c.metadata.rule_ids[0]).expected;c.steps=['操作已确认筛选条件','独立按命中报表行分组计算全部数值指标','核对短剧集合、页面及接口各项指标'];
 c.metadata.requirement_contract=contract;c.metadata.requirement_evidence.expected=c.expected;c.metadata.binding_scope='筛选后六项数值指标逐剧核对；'+(c.actions.some(a=>a.action==='expect-table-records')?'页面及接口均检查':'本条沿用接口检查')+'；不追溯上游来源';
 c.metadata.verification={level:'business',bindings:[{rule_id:c.metadata.rule_ids[0],kind:'positive',assertion_indices:c.actions.flatMap((a,i)=>a.action==='expect-table-records'||a.action==='api-request'&&a.expect?.records?[i]:[]),oracle:{kind:'fixture',description:'期望由执行前固定样本按筛选聚合独立生成，禁止从响应回填',rule_ids:c.metadata.rule_ids},review:{reviewer:'Codex',reason:'对照六项指标及总收入，检查筛选后聚合和比率'}}]};
}
const frozen='cases/bound/top-drama-1166882899001025662/filter-all-metrics-'+Date.now()+'.json';writeDocument(frozen,{schema_version:1,metadata:{requirement_id:'1166882899001025662',requirement_contract:contract},cases});writeDocument(dir+'/filter-metrics-expectations.json',{source:frozen,rows,expectations});
const task=require('../tools/test-task-state').createTestTask({schema_version:1,test_task_id:'TOP-DRAMA-FILTER-ALL-METRICS-'+Date.now(),title:'筛选后全部数值指标复核',status:'planned',case_source:{kind:'file',ref:frozen,revision:'sha256:'+sha256File(frozen)},selection:{mode:'all'},environment_ref:'top-drama-test',actors:{primary:{account_profile:'top-drama-session'}},execution_policy:{allowed:['ui-write','api-write','db-read','test-data-create','direct-db-write'],forbidden:['frontend-mock']},data_refs:[],data_fixtures:fixtures});
const run=require('../tools/run-state').createRun({taskFile:task.file});console.log(JSON.stringify({started:run.file,cases:ids.length,fixture_rows:rows.length}));
process.env.PLAYWRIGHT_STORAGE_STATE_PRIMARY=path.resolve('.test-workbench/experiments/top-drama/auth.json');await require('../tools/playwright-runner').executeRun({runFile:run.file});require('../tools/run-report').writeRunReport(run.file);
const actual=readDocument(run.file);assert.equal(actual.data_fixtures.status,'cleaned');
for(const c of cases){const attempt=actual.results[c.case_id].attempts.at(-1),business=require('../tools/business-verification').assessCase(c,attempt,{run:actual,sourceVerified:true}),status=attempt.outcome==='FAIL'?'failed':attempt.outcome==='ERROR'?'error':business.status==='passed'?'passed':'partial',reason=status==='passed'?'筛选结果及六项数值指标检查通过':attempt.actual?.message?.split('\n')[0]||business.reason;
 assessment.assessments[c.case_id]={status:['failed','error'].includes(status)?'not-evaluated':status,run_file:run.file,reason,scope:c.metadata.binding_scope,execution_outcome:attempt.outcome};Object.assign(results.details.find(d=>d.case_id===c.case_id),{status,reason,scope:c.metadata.binding_scope,limitations:[],execution_outcome:attempt.outcome,attempt_message:reason,run_file:run.file,frozen_source:frozen,source_verified:true,business,failed_step:attempt.actual?.failed_step});c.metadata.execution_assessment={status,run_file:run.file,frozen_source:frozen};current.cases[current.cases.findIndex(x=>x.case_id===c.case_id)]=c;
 console.log(JSON.stringify({id:c.case_id,status,reason}));}
assert.equal(JSON.stringify(current.cases.filter(c=>!ids.includes(c.case_id))),before);assert.equal(JSON.stringify(results.details.filter(c=>!ids.includes(c.case_id))),beforeResults);
require('../tools/integrations/tapd').loadEnvFile();const manifest=readDocument(actual.data_fixtures.manifest),db=await require('mysql2/promise').createConnection(require('../tools/database').mysqlConnectionOptions(readDocument('environments/top-drama-test.json')));try{const[r]=await db.query('SELECT COUNT(*) n FROM ad_advertiser_dash_base_metrics_v2_day WHERE dept_name=?',[manifest.lease]);assert.equal(Number(r[0].n),0);}finally{await db.end();}
const cleanup=readDocument(dir+'/cleanup-verification.json');cleanup.leases.push(manifest.lease);cleanup.run_count++;cleanup.verified_at=new Date().toISOString();writeDocument(dir+'/cleanup-verification.json',cleanup);
results.counts=results.details.reduce((a,d)=>(a[d.status]=(a[d.status]||0)+1,a),{});results.history.push({run_file:run.file,status:actual.status,summary:actual.summary,cleanup_status:'cleaned'});current.metadata.execution_summary=results.counts;writeDocument(file,current);fs.writeFileSync(file+'.table.md',require('../tools/case-table').renderTable(current,file,'sha256:'+sha256File(file)));writeDocument(dir+'/execution-results.json',results);writeDocument(dir+'/execution-assessment.json',assessment);
let md=fs.readFileSync(dir+'/execution.md','utf8');md=md.split('\n').map(l=>{const d=results.details.find(d=>ids.includes(d.case_id)&&l.startsWith('| '+d.case_id+' |'));return d?'| '+d.case_id+' | '+d.title+' | '+d.status+' | '+d.reason+' |':l;}).join('\n');md+='\n筛选后六项数值指标复核，共'+ids.length+'条；当前汇总'+JSON.stringify(results.counts)+'；其他'+(44-ids.length)+'条不变。\n';fs.writeFileSync(dir+'/execution.md',md);
writeDocument(dir+'/filter-metrics-result.json',{run_file:run.file,source:frozen,ids,cleanup:0,details:results.details.filter(d=>ids.includes(d.case_id))});
const output='.test-workbench/allure/top-drama-filter-metrics-'+Date.now();require('../tools/allure-report').exportAssessment(dir+'/execution-assessment.json',path.resolve(output+'/results'));for(const name of fs.readdirSync(output+'/results').filter(n=>n.endsWith('-result.json'))){const r=readDocument(output+'/results/'+name);if(r.name.startsWith('TOPDRAMA-AI-')){r.statusDetails.message='测试环境不能使用AI功能，按用户要求跳过，不执行';r.description=r.statusDetails.message;r.labels=r.labels.map(l=>['subSuite','tag'].includes(l.name)?{...l,value:'测试环境不能使用，跳过'}:l);writeDocument(output+'/results/'+name,r);}}
writeDocument(dir+'/report-location.json',{results:output+'/results',report:output+'/report',port:5059});console.log(JSON.stringify({counts:results.counts,other_cases_unchanged:44-ids.length,cleanup:0,report:output+'/report'}));
})().catch(e=>{console.error(e.stack||e.message);process.exitCode=1});
