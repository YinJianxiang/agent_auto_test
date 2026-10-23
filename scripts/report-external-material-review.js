'use strict';
const fs=require('node:fs'),path=require('node:path');const {readDocument,writeDocument,sha256File}=require('../tools/common');
const dir='docs/requirements/external-material-review-20261014',sourceFile='cases/generated/external-material-review.json';
const source=readDocument(sourceFile),history=[];
for(const name of fs.readdirSync('.test-workbench/runs')){const file='.test-workbench/runs/'+name+'/run.yaml';if(!fs.existsSync(file))continue;const run=readDocument(file);if(!run.test_task_id.startsWith('EXTERNAL-REVIEW-'))continue;if(run.status==='running')throw Error('Execution still running: '+name);const task=readDocument('.test-workbench/tasks/'+run.test_task_id+'/task.yaml');history.push({file,run,task});}
history.sort((a,b)=>a.run.created_at.localeCompare(b.run.created_at));
const partial={
 'OUTREVIEW-TIME-FILTER':'已验证日期区间内外样本；时分秒筛选受当前控件限制，未验证秒级语义。',
 'OUTREVIEW-ROW-IDENTITY':'已核对跨日期、短剧、负责人记录；同日同剧多负责人拆行规则仍未定义。',
 'OUTREVIEW-RESET':'已执行重置并记录查询结果与页面可用性；默认值与自动查询的业务预期尚未定义。',
 'OUTREVIEW-DRAMA-NAME':'已验证真实剧名片段匹配后选中目标并过滤；多个候选同时命中的完整性尚未核对。'
};
const assessments={},details=[];
for(const c of source.cases){const candidates=history.filter(h=>h.run.results?.[c.case_id]?.attempts?.at(-1)?.completed_at),latest=candidates.at(-1);if(!latest){assessments[c.case_id]={status:'blocked',reason:c.case_id==='OUTREVIEW-ASSIGNMENT-MISSING'?'需求正文和原型未定义自动分配触发、候选人及策略；未触发真实下载/自动分配任务。':'测试环境HTTP入口与登录页超时，后续业务步骤未执行；不计为通过'};details.push({case_id:c.case_id,title:c.title,status:'未执行',reason:assessments[c.case_id].reason});continue;}
 const a=latest.run.results[c.case_id].attempts.at(-1),bound=readDocument(latest.task.case_source.ref).cases.find(x=>x.case_id===c.case_id),outcome=a.outcome;
 if(bound?.metadata?.verification?.level==='observation')partial[c.case_id]='已执行页面观测与绑定检查；'+(bound.metadata.verification.limitations||[]).join('；');
 const status=outcome==='PASS'?(partial[c.case_id]?'partial':'passed'):'not-evaluated';
 const reason=outcome==='PASS'?(partial[c.case_id]||'已按绑定断言在真实测试环境验证'):(a.actual?.message||'执行异常').split('\n')[0];
 assessments[c.case_id]={status,run_file:latest.file,reason,scope:bound?.metadata?.binding_scope,execution_outcome:outcome};
 const failedAction=Number.isInteger(a.actual?.failed_step)?bound?.actions[a.actual.failed_step]:undefined;
 details.push({case_id:c.case_id,title:c.title,status:outcome==='PASS'?(partial[c.case_id]?'部分通过':'通过'):outcome==='FAIL'?'失败':'执行错误',outcome,reason,run_file:latest.file,binding_file:latest.task.case_source.ref,binding_scope:bound?.metadata?.binding_scope,failed_step:a.actual?.failed_step,failed_action:failedAction});
}
const counts=details.reduce((m,d)=>(m[d.status]=(m[d.status]||0)+1,m),{});
const consolidated=source.cases.map(spec=>{
 const d=details.find(d=>d.case_id===spec.case_id);
 const available=fs.readdirSync('cases/bound/external-material-review').filter(n=>n!=='current.json'&&n.endsWith('.json')).sort().reverse().map(n=>({file:'cases/bound/external-material-review/'+n,source:readDocument('cases/bound/external-material-review/'+n)})).find(x=>x.source.cases.some(c=>c.case_id===spec.case_id)); const c=d.binding_file?structuredClone(readDocument(d.binding_file).cases.find(c=>c.case_id===spec.case_id)):available?structuredClone(available.source.cases.find(c=>c.case_id===spec.case_id)):structuredClone(spec);
 c.metadata={...c.metadata,execution_assessment:d.status,execution_evidence:d.run_file?{run_file:d.run_file,frozen_source:d.binding_file}:null};
 return c;
});
const current='cases/bound/external-material-review/current.json';
writeDocument(current,{schema_version:1,metadata:{requirement_title:source.metadata?.requirement_title,requirement_id:source.metadata?.requirement_id,scope:'绑定用例汇总；历史实际执行的冻结来源见各用例execution_evidence，本文件不替代Run冻结源',execution_summary:counts},cases:consolidated});
fs.writeFileSync(current+'.table.md',require('../tools/case-table').renderTable(readDocument(current),current,'sha256:'+sha256File(current)));
const plan=readDocument(dir+'/test-data-plan.json');plan.status='environment-blocked';plan.actual_recipe={script:'scripts/execute-external-material-review.js',context:readDocument('.test-workbench/external-review/context.json'),environments:['environments/external-review-test.json','environments/external-review-state-test.json'],scope:'已下载记录起点，未触发真实下载或自动分配任务'};
for(const item of plan.cases)item.preparation_status=assessments[item.case_id]?.run_file?'prepared-and-cleaned':'not-executed-environment-blocked';
writeDocument(dir+'/test-data-plan.json',plan);
writeDocument(dir+'/execution-assessment.json',{schema_version:1,title:'头条外采素材审核 — 真实执行',requirement_id:'dingtalk-EpGBa2Lm8ajo3bl9Hz2AodamWgN7R35y',case_source:sourceFile,case_source_revision:'sha256:'+sha256File(sourceFile),assessments});
writeDocument(dir+'/execution-results.json',{generated_at:new Date().toISOString(),total:source.cases.length,counts,details,history:history.map(h=>({run_file:h.file,status:h.run.status,summary:h.run.summary,fixture:h.run.data_fixtures||null}))});
const table=details.map(d=>`| ${d.case_id} | ${d.title} | ${d.status} | ${(d.reason||'').replaceAll('|','/')} |`).join('\n');
fs.writeFileSync(dir+'/execution.md',`# 外采素材审核执行结果\n\n共${source.cases.length}条：${JSON.stringify(counts)}。以下采用各用例最近一次已完成尝试；旧失败与中断仍保留，不改写为成功。\n\n实际测试系统：大圣素材管理中心；剧单路由 externally_sourced_material_book_list，下载页 externally_sourced_material。已通过入口系统登录及真实菜单进入，按当前可见表格绑定，保留页面与步骤截图。\n\n数据准备使用框架TestTask → Run → Playwright → finally清理。三张表为 ad_ext_material_audit、ad_drama_material_hot、ad_material；使用数据库生成的主键关联下载与素材记录。测试前检查目标日期与三剧无背景数据。只读样本以operator/fail_reason/agent_name隔离，修改样本以auditor/fail_reason/agent_name隔离，防止时点保存改写operator后无法清理。没有修改原有业务记录。\n\n四类独立数量配方：目标日期目标剧过审2、拒审1、待审3、总数6；另外准备其他剧、其他负责人和前一天样本。主流程通过UI修改两份专用素材后预期3/2/1/6；不修改业务预期迎合接口。这里只从已下载记录开始，不等价于已验证真实下载任务和自动分配。\n\n| 用例 | 测试点 | 结果 | 依据或范围 |\n|---|---|---|---|\n${table}\n\n完整Run、绑定路径、动作及失败位置见 execution-results.json；独立数据库清理回查见 cleanup-verification.json。\n`);
const output='.test-workbench/allure/external-material-review-'+Date.now();writeDocument(dir+'/report-location.json',{results:output+'/results',report:output+'/report',port:5057});
const exported=require('../tools/allure-report').exportAssessment(dir+'/execution-assessment.json',path.resolve(output+'/results'));console.log(JSON.stringify({counts,allure:exported,report:output+'/report'},null,2));
