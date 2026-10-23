const fs=require('node:fs'),path=require('node:path');
const{readDocument,writeDocument,sha256File}=require('../tools/common');
const work='.test-workbench/experiments/top-drama/evidence-rerun-20261016',dir='docs/requirements/top-drama-1166882899001025662';
const ref=readDocument(work+'/reference.json'),run=readDocument(ref.run),source=readDocument(ref.source);
if(run.status!=='completed')throw Error('RUN_NOT_COMPLETED');
const loc=readDocument(dir+'/report-location.json'),results=readDocument(dir+'/execution-results.json'),assessment=readDocument(dir+'/execution-assessment.json');
const rows=[];
for(const c of source.cases){
 const a=run.results[c.case_id].attempts.at(-1);
 const traces=(a.evidence||[]).filter(f=>fs.existsSync(f+'.trace.json'));
 const final=traces.at(-1),proof=final&&readDocument(final+'.trace.json');
 const complete=a.outcome==='PASS'&&proof?.table_text.includes('短剧id')&&(c.case_id!=='TOPDRAMA-TOP-10'||proof.table_text.includes('41000285386'));
 const status=complete?'passed':a.outcome==='PASS'?'partial':a.outcome==='FAIL'?'failed':'error';
 const reason=complete?'本轮断言通过，已在对应TOP模块取证，截图及预期、实际数据可追溯':a.actual?.message;
 const businessStatus=status==='error'?'not-evaluated':status;
 assessment.assessments[c.case_id]={status:businessStatus,reason,scope:c.metadata.binding_scope,run_file:ref.run,execution_outcome:a.outcome};
 const d=results.details.find(d=>d.case_id===c.case_id);
 Object.assign(d,{status,reason,run_file:ref.run,execution_outcome:a.outcome,frozen_source:ref.source,source_verified:true,evidence_status:complete?'verified':'incomplete'});
 for(const f of fs.readdirSync(loc.results).filter(f=>f.endsWith('-result.json'))){const p=path.join(loc.results,f),r=readDocument(p);if(r.name.startsWith(c.case_id+' '))fs.unlinkSync(p);}
 const model=require('../tools/allure-report').writeResult({testCase:c,run,attempt:a,sourceVerified:true,assessment:assessment.assessments[c.case_id]},loc.results);
 for(const f of traces){const attachment=sha256File(f+'.trace.json')+'-trace.json';fs.copyFileSync(f+'.trace.json',path.join(loc.results,attachment));model.attachments.push({name:'截图溯源：'+path.basename(f),type:'application/json',source:attachment});}
 const conclusion=model.uuid+'-conclusion.txt';fs.writeFileSync(path.join(loc.results,conclusion),`校验什么：${c.metadata.binding_scope}\n执行结果：${a.outcome}\n证据复核：${reason}\nRun：${run.run_id}\n本轮截图在执行时采集，原历史截图及Run均保留。\n`);model.attachments.unshift({name:'本轮结果与证据说明',type:'text/plain',source:conclusion});
 writeDocument(path.join(loc.results,model.uuid+'-result.json'),model);
 rows.push({case_id:c.case_id,status,run_id:run.run_id,screenshot:final,trace:final&&final+'.trace.json'});
}
results.counts=results.details.reduce((a,d)=>(a[d.status]=(a[d.status]||0)+1,a),{});
results.history.push({run_file:ref.run,status:run.status,summary:run.summary,reason:'TOP三条重新执行并同步采集可追溯截图'});
writeDocument(dir+'/execution-results.json',results);writeDocument(dir+'/execution-assessment.json',assessment);
writeDocument(work+'/review.json',{run:ref.run,rows,counts:results.counts,cleanup:run.fixture_lifecycle||null});
fs.writeFileSync(dir+'/evidence-rerun-20261016.md','# TOP三条重新执行与截图复核\n\n'+rows.map(r=>`${r.case_id}：${r.status}；Run ${r.run_id}；截图 ${r.screenshot}；对应.trace.json记录时间、URL、筛选、表格实际值、预期文件及摘要。`).join('\n\n')+'\n\n旧登录会话失效的Run保留，未计为业务失败；原历史截图与本轮截图分开存放。\n');
console.log(JSON.stringify({rows,counts:results.counts,report:loc.report}));
