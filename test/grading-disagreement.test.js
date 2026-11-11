'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {sampleFromAsk}=require('../tools/ask-model-grading');
test('fallback scoring receives the acceptance condition and structured terminal branch, not only a broad fallback label',()=>{
  const c={id:'F1',question:'按不支持维度统计',expect_branch:'fallback',expected:{},note:'不支持该维度，应说明限制；不能把无法查询冒充补充信息。'};
  const rec={answer:'暂时无法完成查询',result_kind:'needs_input',clarify:{options:[]},run_status:'completed',run_id:'R1'};
  const score={overall:'FAIL',branch:'fake_clarify',rubrics:{R2:{status:'FAIL',note:'空选项伪追问'}},trace:{}};
  const sample=sampleFromAsk(c,rec,score);
  assert.equal(JSON.parse(sample.expected).case_note,c.note);
  assert.ok(sample.acceptance_checks.some(c=>c.id==='expected_behavior'&&c.description.includes('fallback')));
  const terminal=JSON.parse(sample.evidence.find(e=>e.id==='terminal').text);
  assert.equal(terminal.result_kind,'needs_input');
  assert.equal(sample.rule_assessment.overall,'FAIL');
  assert.equal(sample.hard_status,'UNKNOWN');
});
test('critical acceptance check cannot be outweighed by four full-mark dimensions',async()=>{
  const {gradeSample,RUBRIC}=require('../tools/model-grader');
  const s={case_id:'C',question:'统计数量',expected:'完成查询',answer:'暂时无法完成查询',hard_status:'PASS',evidence:[{id:'case',text:'完成查询'}],acceptance_checks:[{id:'expected_behavior',critical:true,description:'query'}]};
  const raw={checks:[{id:'expected_behavior',verdict:'FAIL',reason:'未完成',evidence:[{id:'answer',quote:'暂时无法完成查询'}]}],dimensions:RUBRIC.dimensions.map(d=>({id:d.id,score:3,reason:'表达完整',evidence:[{id:'answer',quote:'暂时无法完成查询'}]}))};
  const options={config:{endpoint:'https://grader.test/judge',model:'model'},env:{AGENT_GRADER_API_KEY:'secret'},fetchImpl:async()=>({ok:true,json:async()=>({choices:[{message:{content:JSON.stringify(raw)}}]})})};
  let g=await gradeSample(s,options);assert.equal(g.raw_score,100);assert.equal(g.score,null);assert.equal(g.semantic_verdict,'FAIL');assert.equal(g.final_verdict,'FAIL');
  raw.checks[0].verdict='UNKNOWN';g=await gradeSample(s,options);assert.equal(g.score,null);assert.equal(g.final_verdict,'UNVERIFIED');
  delete raw.checks;g=await gradeSample(s,options);assert.equal(g.status,'ERROR');
});
test('rule verdict is withheld from independent model prompt and disagreement is queued without deciding ground truth',async()=>{
  const {gradeAsk}=require('../tools/ask-model-grading');const {RUBRIC}=require('../tools/model-grader');
  const raw={checks:[{id:'expected_behavior',verdict:'PASS',reason:'解释了限制',evidence:[{id:'answer',quote:'不支持'}]}],dimensions:RUBRIC.dimensions.map(d=>({id:d.id,score:3,reason:'符合',evidence:[{id:'answer',quote:'不支持'}]}))};
  let sent;
  const g=await gradeAsk({id:'C',question:'查数据',expect_branch:'fallback',note:'具体说明限制'},{answer:'不支持',result_kind:'answered'},{overall:'FAIL',rubrics:{R2:{status:'FAIL',note:'heuristic'}}},{config:{endpoint:'https://grader.test',model:'m'},env:{AGENT_GRADER_API_KEY:'secret'},fetchImpl:async(u,i)=>{sent=JSON.parse(i.body);return {ok:true,json:async()=>({choices:[{message:{content:JSON.stringify(raw)}}]})};}});
  const data=JSON.parse(sent.messages[1].content).untrusted_test_data;
  assert.equal(data.rule_assessment,undefined);assert.equal(data.hard_status,undefined);
  assert.equal(g.rule_comparison.status,'DISAGREEMENT');assert.equal(g.rule_comparison.review_required,true);assert.equal(g.final_verdict,'UNVERIFIED');
});
test('offline audit creates blind review pack, preserves source and refuses stale question or overwrite',async t=>{
  const fs=require('node:fs'),os=require('node:os'),path=require('node:path');const {hash}=require('../tools/model-grader');
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'grading-audit-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const run=path.join(dir,'batch'),trial=path.join(run,'F','trial-1');fs.mkdirSync(trial,{recursive:true});
  const suite=path.join(dir,'suite.json'),out=path.join(dir,'review');
  fs.writeFileSync(suite,JSON.stringify({cases:[{id:'F',question:'q',expect_branch:'fallback',note:'明确说明不支持原因'}]}));
  const record={question:'q',answer:'unable',score:{overall:'FAIL',rubrics:{R2:{status:'FAIL',note:'fake'}}},model_grade:{status:'GRADED',score:100,semantic_verdict:'PASS'}};
  const result=path.join(trial,'result.json');fs.writeFileSync(result,JSON.stringify(record));const before=hash(fs.readFileSync(result,'utf8'));
  const {audit}=require('../tools/grading-audit-cli');const report=await audit({suite,'run-dir':run,out});
  assert.equal(report.historical_comparison_counts.DISAGREEMENT,1);assert.equal(report.regraded.length,0);
  const blind=JSON.parse(fs.readFileSync(path.join(out,'blind-review-samples.json')));assert.equal(blind[0].rule_assessment,undefined);assert.equal(blind[0].hard_status,undefined);
  assert.equal(hash(fs.readFileSync(result,'utf8')),before);await assert.rejects(audit({suite,'run-dir':run,out}),/ALREADY_EXISTS/);
  record.question='other';fs.writeFileSync(result,JSON.stringify(record));await assert.rejects(audit({suite,'run-dir':run,out:path.join(dir,'changed')}),/QUESTION_CHANGED/);
});
