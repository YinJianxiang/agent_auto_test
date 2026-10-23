'use strict';
const fs=require('fs'),path=require('path'),mysql=require('mysql2/promise');
const {readDocument,writeDocument,sha256File}=require('../tools/common');
require('../tools/integrations/tapd').loadEnvFile();
const dir='docs/requirements/top-drama-1166882899001025662',sourceFile='cases/generated/top-drama-1166882899001025662.json';
async function main(){
 const source=readDocument(sourceFile),plan=readDocument(dir+'/binding-plan.json'),aiEvidence=readDocument(dir+'/ai-dependency-evidence.json'),history=[];
 for(const name of fs.readdirSync('.test-workbench/runs')){const file='.test-workbench/runs/'+name+'/run.yaml';if(!fs.existsSync(file))continue;const run=readDocument(file);if(!run.test_task_id.startsWith('TOP-DRAMA-'))continue;if(run.status==='running')throw Error('Run still active: '+name);if(run.data_fixtures&&run.data_fixtures.status!=='cleaned')throw Error('Run cleanup incomplete: '+name);const task=readDocument('.test-workbench/tasks/'+run.test_task_id+'/task.yaml');history.push({file,run,task});}
 history.sort((a,b)=>a.run.created_at.localeCompare(b.run.created_at));
 const assessments={},details=[],consolidated=[];
 for(const spec of source.cases){
  const latest=history.filter(h=>h.run.results?.[spec.case_id]?.attempts?.at(-1)?.completed_at).at(-1);
  if(!latest){const reason=plan.blocked[spec.case_id]||'未取得已结束的执行证据';assessments[spec.case_id]={status:'blocked',reason};details.push({case_id:spec.case_id,title:spec.title,status:'blocked',reason});consolidated.push({...structuredClone(spec),metadata:{...spec.metadata,execution_status:'blocked',blocked_reason:reason}});continue;}
  const attempt=latest.run.results[spec.case_id].attempts.at(-1);const frozen=readDocument(latest.task.case_source.ref);const bound=frozen.cases.find(c=>c.case_id===spec.case_id);
  const sourceVerified=latest.task.case_source.revision==='sha256:'+sha256File(latest.task.case_source.ref);
  const business=require('../tools/business-verification').assessCase(bound,attempt,{sourceVerified,run:latest.run});
  const limitations=bound.metadata.verification.limitations||[];
  const status=attempt.outcome==='PASS'?(business.status==='passed'?'passed':'partial'):attempt.outcome==='FAIL'?'failed':'error';
  const dependencyError=latest.run.run_id===aiEvidence.run_id&&aiEvidence.case_ids.includes(spec.case_id)&&attempt.outcome!=='PASS';
  const reason=dependencyError?aiEvidence.observed_message+'；未取得AI分析结果，不能验收短剧分析口径':status==='passed'?'本次独立断言已通过，范围见binding_scope':status==='partial'?limitations.join('；')||business.reason:attempt.actual?.message?.split('\n')[0]||attempt.outcome;
  assessments[spec.case_id]={status:status==='failed'||status==='error'?'not-evaluated':status,run_file:latest.file,reason,scope:bound.metadata.binding_scope,execution_outcome:attempt.outcome};
  details.push({case_id:spec.case_id,title:spec.title,status,execution_outcome:attempt.outcome,reason,attempt_message:attempt.actual?.message?.split('\n')[0],failure_category:dependencyError?'upstream-403':status==='failed'?'assertion-failed':null,scope:bound.metadata.binding_scope,limitations,run_file:latest.file,frozen_source:latest.task.case_source.ref,source_verified:sourceVerified,business,failed_step:attempt.actual?.failed_step});
  const current=structuredClone(bound);current.metadata.execution_assessment={status,run_file:latest.file,frozen_source:latest.task.case_source.ref};consolidated.push(current);
 }
 const leases=[];for(const h of history){const manifests=path.join(path.dirname(h.file),'data-fixtures');if(!fs.existsSync(manifests))continue;for(const name of fs.readdirSync(manifests).filter(n=>n.endsWith('.json'))){const m=readDocument(path.join(manifests,name));leases.push(m.lease);}}
 const connection=await mysql.createConnection(require('../tools/database').mysqlConnectionOptions(readDocument('environments/top-drama-test.json')));let residual;
 try{const [rows]=await connection.query('SELECT COUNT(*) AS count FROM ad_advertiser_dash_base_metrics_v2_day WHERE dept_name IN (?)',[leases]);residual=Number(rows[0].count);}finally{await connection.end();}
 writeDocument(dir+'/cleanup-verification.json',{verified_at:new Date().toISOString(),table:'ad_advertiser_dash_base_metrics_v2_day',lease_column:'dept_name',leases,run_count:history.length,residual_rows:residual});if(residual)throw Error('Residual fixture rows: '+residual);
 const counts=details.reduce((a,d)=>(a[d.status]=(a[d.status]||0)+1,a),{});
 writeDocument(dir+'/execution-results.json',{generated_at:new Date().toISOString(),total:source.cases.length,counts,bound:plan.bound,details,history:history.map(h=>({run_file:h.file,status:h.run.status,summary:h.run.summary,cleanup_status:h.run.data_fixtures?.status||'not-created'}))});
 writeDocument(dir+'/execution-assessment.json',{schema_version:1,title:'盯盘管理者新增TOP短剧 — 真实执行',requirement_id:'1166882899001025662',case_source:sourceFile,case_source_revision:'sha256:'+sha256File(sourceFile),assessments});
 const current='cases/bound/top-drama-1166882899001025662/current.json';writeDocument(current,{schema_version:1,title:source.title,metadata:{requirement_id:'1166882899001025662',scope:'绑定与结果汇总，实际执行版本见各用例frozen_source',execution_summary:counts},cases:consolidated});fs.writeFileSync(current+'.table.md',require('../tools/case-table').renderTable(readDocument(current),current,'sha256:'+sha256File(current)));
 const table=details.map(d=>'| '+[d.case_id,d.title,d.status,(d.reason||'').replaceAll('|','/')].join(' | ')+' |').join('\n');
 fs.writeFileSync(dir+'/execution.md','# TOP短剧绑定与执行报告\n\n总计'+source.cases.length+'条，绑定'+plan.bound+'条。结果：'+JSON.stringify(counts)+'。执行PASS、业务通过、部分验证与未执行分别记录；本报告使用每例最新已结束尝试，早期定位失败仍保留在历史Run。\n\n真实系统：大圣→数据中心→字节→盯盘-管理者，路由dingpan-dashboard-2，TOP查询接口2122。当前页面包含9列指标及6类需求短剧类型。模块位置遵循原型而在透视表下方，与正文冲突，按观察记录而非擅自判定。\n\n测试数据写入测试库报表日表ad_advertiser_dash_base_metrics_v2_day，以UUID dept_name租约隔离。日期10月1日至5日、12个短剧，构造排名1200至100、跨来源900、总消耗600、加权ROI35%、四业务线ROI45%等独立预期。未创建广告项目、未触发媒体投放，未验证原始激活/计费/GMV事件统计。所有本轮租约已独立回查，残留'+residual+'行。\n\nUI覆盖字段、TOP10顺序、类型切换；其余数据规则主要经真实查询接口验证，具体范围见逐例scope。AI仅检验真实助手回复，不以用户提问文本充当答案；文字含正确ID不能替代全部数值与推理正确。需求语义未明确或二期项目保留阻塞。\n\n| 用例 | 测试点 | 结果 | 原因/范围 |\n|---|---|---|---|\n'+table+'\n');
 const output='.test-workbench/allure/top-drama-1166882899001025662-'+Date.now();const exported=require('../tools/allure-report').exportAssessment(dir+'/execution-assessment.json',path.resolve(output+'/results'));
 for(const name of fs.readdirSync(output+'/results').filter(n=>n.endsWith('-result.json'))){const file=output+'/results/'+name;const result=readDocument(file);if(!result.fullName?.endsWith(':TOPDRAMA-FILTER-GOAL'))continue;result.attachments=result.attachments||[];for(const [ext,type]of [['png','image/png'],['json','application/json']]){const evidence='.test-workbench/experiments/top-drama/goal-verification.'+ext;if(!fs.existsSync(evidence))continue;const attachment='goal-ui-verification-attachment.'+ext;fs.copyFileSync(evidence,output+'/results/'+attachment);result.attachments.push({name:'广告优化目标真实页面复现',source:attachment,type});}writeDocument(file,result);}
 writeDocument(dir+'/report-location.json',{results:output+'/results',report:output+'/report',port:5059});console.log(JSON.stringify({counts,cleanup:residual,allure:exported,report:output+'/report'},null,2));
}
main().catch(e=>{console.error(e.stack||e.message);process.exitCode=1});
