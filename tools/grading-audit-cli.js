'use strict';
const fs=require('node:fs'),path=require('node:path');
const {sampleFromAsk,gradeAsk}=require('./ask-model-grading');
const {RUBRIC,hash,scrub,renderGrades}=require('./model-grader');
const {compareGrading}=require('./grading-disagreement');
const {sha256File}=require('./common');
const {resolve}=require('./output-store');
function parse(argv){const a={};for(let i=0;i<argv.length;i+=2){if(!argv[i]?.startsWith('--')||!argv[i+1])throw Error('EXPECTED_OPTION_VALUE');a[argv[i].slice(2)]=argv[i+1];}return a;}
async function audit(a){
  if(!a.suite||!a['run-dir']||!a.out)throw Error('Use --suite <cases.json> --run-dir <existing-batch> --out <new-directory> [--regrade C1,C2 --config <local.json>]');
  require('./integrations/tapd').loadEnvFile();
  const requestedRun=path.resolve(a['run-dir']);
  const suiteFile=resolve(path.resolve(a.suite)),runDir=resolve(requestedRun),out=resolve(path.resolve(a.out));
  if(fs.existsSync(out))throw Error('OUTPUT_ALREADY_EXISTS');
  const suite=JSON.parse(fs.readFileSync(suiteFile,'utf8')),cases=Array.isArray(suite)?suite:suite.cases;
  const ids=(a.regrade || '').split(',').filter(Boolean);
  if(ids.length>10||new Set(ids).size!==ids.length||ids.some(id=>!cases.some(c=>c.id===id)))throw Error('SELECT_UP_TO_10_UNIQUE_EXISTING_CASES');
  const config=a.config?JSON.parse(fs.readFileSync(resolve(path.resolve(a.config)),'utf8')):{};
  const records=[],missing=[];
  for(const c of cases){
    // Only read an existing trial. This command never imports a browser or executes a product request.
    const file=resolve(path.join(requestedRun,c.id,'trial-1','result.json'));
    if(!fs.existsSync(file)){missing.push(c.id);continue;}
    const rec=JSON.parse(fs.readFileSync(file,'utf8'));
    if(rec.question!==c.question)throw Error('CASE_QUESTION_CHANGED:'+c.id);
    const rule=rec.score || JSON.parse(fs.readFileSync(path.join(path.dirname(file),'score.json'),'utf8'));
    const old=rec.model_grade || JSON.parse(fs.readFileSync(path.join(path.dirname(file),'model-grade.json'),'utf8'));
    const sample=scrub(sampleFromAsk(c,rec,rule));
    records.push({case_id:c.id,sample,rule,old_grade:old,old_comparison:compareGrading(rule,old),source:{file,sha256:sha256File(file)},rec,c});
  }
  if(ids.some(id=>!records.some(r=>r.case_id===id)))throw Error('REGRADE_RESULT_MISSING');
  fs.mkdirSync(out,{recursive:true});
  const updates=[];
  for(const id of ids){const r=records.find(r=>r.case_id===id);const grade=await gradeAsk(r.c,r.rec,r.rule,{config});updates.push(grade);
    fs.writeFileSync(path.join(out,`${id}-regrade.json`),JSON.stringify({sample:r.sample,grade,old_grade:r.old_grade},null,2));
    console.log(JSON.stringify({case_id:id,status:grade.status,old_score:r.old_grade.score,new_score:grade.score,semantic_verdict:grade.semantic_verdict,comparison:grade.rule_comparison.status}));
  }
  const count=key=>records.reduce((o,r)=>{const k=r[key].status;o[k]=(o[k]||0)+1;return o;},{});
  const report={version:1,scope:'existing trial-1 only; no product calls; human adjudication pending',source_suite:{file:suiteFile,sha256:sha256File(suiteFile)},source_run_dir:runDir,rubric:RUBRIC,rubric_hash:hash(RUBRIC),historical_comparison_counts:count('old_comparison'),missing,
    cases:records.map(({rec,c,...r})=>r),regraded:updates,
    limitations:['Current suite content pinned for this review; original run did not freeze every acceptance note independently.','Historical rule/model disagreement is not proof of either grader being wrong.','No human reviewer identities or verdicts have been manufactured.','Regraded subset is diagnostic evidence, not thirty-sample calibration.']};
  fs.writeFileSync(path.join(out,'audit.json'),JSON.stringify(report,null,2));
  const review={rubric_hash:hash(RUBRIC),samples:records.map(r=>r.sample),grades:updates,reviews:records.map(r=>({case_id:r.case_id,input_hash:hash(r.sample),rubric_hash:hash(RUBRIC),reviewers:[{id:'',verdict:null,reason:''},{id:'',verdict:null,reason:''}],adjudication:null}))};
  fs.writeFileSync(path.join(out,'review-template.json'),JSON.stringify(review,null,2));
  fs.writeFileSync(path.join(out,'blind-review-samples.json'),JSON.stringify(records.map(r=>{const {rule_assessment,hard_status,...blind}=r.sample;return blind;}),null,2));
  const esc=x=>String(x??'').replaceAll('|','&#124;').replaceAll('<','&lt;').replaceAll('>','&gt;').replace(/[\r\n]/g,' ');
  const lines=['# 评分分歧复核','',`历史样本 ${records.length} 条，仅读取既有trial-1；重评 ${updates.length} 条，业务查询0次。`,'','## 历史对照','','| 用例 | 规则判定 | 旧模型分数 | 旧模型判定 | 对照状态 |','|---|---|---:|---|---|',...records.map(r=>`| ${esc(r.case_id)} | ${esc(r.rule.overall)} | ${r.old_grade.score??'无'} | ${esc(r.old_grade.semantic_verdict)} | ${r.old_comparison.status} |`),'','## 新旧重评','','| 用例 | 旧分数 | 新验收分数 | 新关键项 | 新对照状态 |','|---|---:|---:|---|---|',...updates.map(g=>`| ${esc(g.case_id)} | ${records.find(r=>r.case_id===g.case_id).old_grade.score??'无'} | ${g.score??'不适用'} | ${esc(g.score_status||g.status)} | ${g.rule_comparison.status} |`),'',renderGrades({grades:updates}),'','## 人工评审准备','','先给两位真实评审分别查看 blind-review-samples.json，不先展示规则或模型分数；独立填写review-template.json中两份标签，分歧再仲裁。模板未填写代表未完成人工校准，不代表默认同意机器结论。','','完整数据：[audit.json](audit.json)；评审模板：[review-template.json](review-template.json)。旧业务Run、评分和截图未改写。'];
  fs.writeFileSync(path.join(out,'report.md'),lines.join('\n'));
  console.log(JSON.stringify({report:path.join(out,'report.md'),counts:report.historical_comparison_counts,regraded:updates.length}));
  return report;
}
if(require.main===module)audit(parse(process.argv.slice(2))).catch(e=>{console.error(/^CASE_QUESTION_CHANGED|^REGRADE_RESULT_MISSING|^SELECT_UP_TO|^OUTPUT_ALREADY|^Use /.test(e.message)?e.message:'GRADING_AUDIT_FAILED');process.exitCode=1;});
module.exports={audit};
