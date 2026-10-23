'use strict';
const fs=require('fs'),path=require('path'),assert=require('assert/strict');
const {readDocument,writeDocument,sha256File}=require('../tools/common');
const dir='docs/requirements/top-drama-1166882899001025662',file='cases/bound/top-drama-1166882899001025662/current.json';
const current=readDocument(file),results=readDocument(dir+'/execution-results.json'),assessment=readDocument(dir+'/execution-assessment.json');
const ids=current.cases.filter(c=>c.case_id.startsWith('TOPDRAMA-AI-')).map(c=>c.case_id);assert.equal(ids.length,3);
const beforeCases=JSON.stringify(current.cases.filter(c=>!ids.includes(c.case_id))),beforeResults=JSON.stringify(results.details.filter(c=>!ids.includes(c.case_id)));
const reason='测试环境不能使用AI功能，按用户要求跳过，不执行';
if(!fs.existsSync(dir+'/ai-skip-decision.json'))writeDocument(dir+'/ai-skip-decision.json',{recorded_at:new Date().toISOString(),reason,case_ids:ids,previous_cases:current.cases.filter(c=>ids.includes(c.case_id)),previous_results:results.details.filter(c=>ids.includes(c.case_id)),previous_assessments:Object.fromEntries(ids.map(id=>[id,assessment.assessments[id]]))});
for(const id of ids){
 const c=current.cases.find(c=>c.case_id===id),d=results.details.find(c=>c.case_id===id);
 c.actions=[];c.metadata.execution_status='skipped';c.metadata.binding_status='blocked';c.metadata.skip_reason=reason;c.metadata.binding_scope=reason;c.metadata.execution_assessment={status:'blocked',reason};
 assessment.assessments[id]={status:'blocked',reason,scope:reason,execution_outcome:'NOT_RUN'};
 Object.assign(d,{status:'blocked',reason,scope:reason,limitations:[],execution_outcome:'NOT_RUN',business:{status:'blocked',reason}});
 for(const key of ['run_file','frozen_source','source_verified','failed_step','attempt_message'])delete d[key];
}
assert.equal(JSON.stringify(current.cases.filter(c=>!ids.includes(c.case_id))),beforeCases);assert.equal(JSON.stringify(results.details.filter(c=>!ids.includes(c.case_id))),beforeResults);
results.counts=results.details.reduce((a,d)=>(a[d.status]=(a[d.status]||0)+1,a),{});results.bound=current.cases.filter(c=>c.actions.length).length;
current.metadata.execution_summary=results.counts;
writeDocument(file,current);fs.writeFileSync(file+'.table.md',require('../tools/case-table').renderTable(current,file,'sha256:'+sha256File(file)));
writeDocument(dir+'/execution-results.json',results);writeDocument(dir+'/execution-assessment.json',assessment);
let md=fs.readFileSync(dir+'/execution.md','utf8');md=md.split('\n').map(l=>{const id=ids.find(id=>l.startsWith('| '+id+' |'));return id?'| '+id+' | '+current.cases.find(c=>c.case_id===id).title+' | skipped | '+reason+' |':l;}).join('\n');md+='\nAI三条用例按用户要求跳过：测试环境不能使用。历史执行记录保留，不作为本次失败统计。当前汇总：'+JSON.stringify(results.counts)+'。\n';fs.writeFileSync(dir+'/execution.md',md);
const output='.test-workbench/allure/top-drama-ai-skipped-'+Date.now();const exported=require('../tools/allure-report').exportAssessment(dir+'/execution-assessment.json',path.resolve(output+'/results'));
writeDocument(dir+'/report-location.json',{results:output+'/results',report:output+'/report',port:5059});
for(const name of fs.readdirSync(output+'/results').filter(n=>n.endsWith('-result.json'))){const r=readDocument(output+'/results/'+name);if(ids.some(id=>r.name.startsWith(id+' — '))){assert.equal(r.status,'skipped');r.statusDetails.message=reason;r.description='跳过原因：'+reason+'\n历史执行记录保留，当前不执行、不计为失败。';r.labels=r.labels.map(l=>['subSuite','tag'].includes(l.name)?{...l,value:'测试环境不能使用，跳过'}:l);writeDocument(output+'/results/'+name,r);}}
console.log(JSON.stringify({skipped:ids,reason,other_cases_unchanged:41,counts:results.counts,exported}));
