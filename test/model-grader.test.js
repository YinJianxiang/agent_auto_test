'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { RUBRIC, hash, gradeSample, calibrate, renderGrades } = require('../tools/model-grader');
const sample = () => ({ case_id:'C1',question:'查不支持组合',expected:'明确指出不支持',answer:'该组合不支持',hard_status:'PASS',evidence:[{id:'rule',text:'该组合不支持'}] });
const raw = score => ({dimensions:RUBRIC.dimensions.map(d=>({id:d.id,score,reason:'符合约束',evidence:[{id:'answer',quote:'不支持'}]}))});
const config = {endpoint:'https://grader.example.test/judge',model:'test-model'};
const env = {AGENT_GRADER_API_KEY:'test-secret-key'};
const respond = data => async () => ({ok:true,json:async()=>({choices:[{message:{content:JSON.stringify(data)}}]})});
test('unconfigured grader never invents score or pass; hard failure retained', async()=>{
  const s=sample();let g=await gradeSample(s,{env:{}});assert.equal(g.status,'NOT_CONFIGURED');assert.equal(g.score,null);assert.equal(g.final_verdict,'UNVERIFIED');
  s.hard_status='FAIL';g=await gradeSample(s,{env:{}});assert.equal(g.final_verdict,'FAIL');
});
test('real transport contract, citation validation, and immutable hard-failure gate',async()=>{
  const s=sample();s.hard_status='FAIL';let request;
  const g=await gradeSample(s,{config,env,fetchImpl:async(url,init)=>{request={url,init};return respond(raw(3))();}});
  assert.equal(g.score,100);assert.equal(g.semantic_verdict,'PASS');assert.equal(g.final_verdict,'FAIL');assert.equal(request.init.redirect,'error');
  assert.equal(JSON.parse(request.init.body).model,'test-model');assert.equal(JSON.stringify(g).includes(env.AGENT_GRADER_API_KEY),false);
  const bad=raw(3);bad.dimensions[0].evidence[0].quote='不存在的证据';const invalid=await gradeSample(sample(),{config,env,fetchImpl:respond(bad)});assert.equal(invalid.status,'ERROR');assert.equal(invalid.score,null);
});
test('provider failures, invalid JSON and abstention are unverified; no automatic retry',async()=>{
  let calls=0;
  const g=await gradeSample(sample(),{config,env,fetchImpl:async()=>{calls++;return {ok:false,status:503};}});
  assert.equal(calls,1);assert.equal(g.status,'ERROR');assert.equal(g.final_verdict,'UNVERIFIED');
  const abstain=await gradeSample(sample(),{config,env,fetchImpl:respond({abstain:true,reason:'缺少业务证据'})});assert.equal(abstain.status,'ABSTAIN');assert.equal(abstain.score,null);
  const invalid=await gradeSample(sample(),{config,env,fetchImpl:async()=>({ok:true,json:async()=>({choices:[{message:{content:'broken'}}]})})});assert.equal(invalid.status,'ERROR');
});
test('secrets removed before sending, unsafe endpoint refused, HTML escaped',async()=>{
  const s=sample();s.answer+=' test-secret-key';let body;
  await gradeSample(s,{config,env,fetchImpl:async(u,i)=>{body=i.body;return respond(raw(3))();}});assert.equal(body.includes('test-secret-key'),false);
  assert.equal((await gradeSample(s,{config:{...config,endpoint:'http://remote.test'},env})).status,'ERROR');
  const g=await gradeSample(sample(),{config,env,fetchImpl:respond(raw(3))});g.case_id='<script>';assert.ok(!renderGrades({grades:[g]}).includes('<script>'));
});
function calibration(n=30){
  const samples=Array.from({length:n},(_,i)=>({...sample(),case_id:`C${i}`,question:`独立场景${i}`}));
  const reviews=samples.map((s,i)=>({case_id:s.case_id,input_hash:hash(s),rubric_hash:hash(RUBRIC),reviewers:[{id:'A',verdict:i%2?'PASS':'FAIL'},{id:'B',verdict:i%2?'PASS':'FAIL'}]}));
  const grades=samples.map((s,i)=>({case_id:s.case_id,input_hash:hash(s),rubric_hash:hash(RUBRIC),model:'test-model',status:'GRADED',semantic_verdict:i%2?'PASS':'FAIL'}));
  return {samples,reviews,grades,rubric_hash:hash(RUBRIC)};
}
test('two-reviewer calibration computes failure recall, false accepts and disagreements',()=>{
  const input=calibration();let out=calibrate(input);assert.equal(out.status,'CALIBRATED');assert.equal(out.metrics.failure_recall,1);
  input.grades[0].semantic_verdict='PASS';out=calibrate(input);assert.equal(out.metrics.confusion.fn,1);assert.equal(out.metrics.false_acceptance_rate,1/15);assert.equal(out.status,'NEEDS_CALIBRATION');assert.equal(out.disagreements.length,1);
  input.reviews[0].reviewers[1].verdict='PASS';assert.throws(()=>calibrate(input),/ADJUDICATION/);
  input.reviews[0].adjudication={reviewer:'C',verdict:'FAIL',reason:'依据原始证据'};assert.equal(calibrate(input).metrics.human_agreement,29/30);
});
test('missing samples, one-class data, stale rubric and duplicate reviews cannot calibrate',()=>{
  assert.equal(calibrate(calibration(2)).status,'INSUFFICIENT_DATA');
  const input=calibration();input.grades[0].rubric_hash='old';assert.equal(calibrate(input).status,'INSUFFICIENT_DATA');
  input.reviews[0].input_hash='old';assert.throws(()=>calibrate(input),/STALE/);
  const duplicate=calibration();duplicate.reviews.push(duplicate.reviews[0]);assert.throws(()=>calibrate(duplicate),/REVIEW/);
  const one=calibration();for(const r of one.reviews)for(const h of r.reviewers)h.verdict='PASS';for(const g of one.grades)g.semantic_verdict='PASS';assert.equal(calibrate(one).metrics.failure_recall,null);assert.equal(calibrate(one).status,'INSUFFICIENT_DATA');
});
test('ask adapter never converts legacy heuristic PASS into verified hard PASS',()=>{
  const {sampleFromAsk}=require('../tools/ask-model-grading');
  const c={id:'C',question:'查数据',expected:{count:1},expect_branch:'query'};
  const rec={answer:'1',run_id:'R'};
  assert.equal(sampleFromAsk(c,rec,{overall:'PASS'}).hard_status,'UNKNOWN');
  rec.hard_verification={status:'FAIL'};assert.equal(sampleFromAsk(c,rec,{overall:'PASS'}).hard_status,'FAIL');
});
test('native HTTP integration sends configured request and parses actual response',async()=>{
  const http=require('node:http');
  let request;
  const server=http.createServer((req,res)=>{let body='';req.on('data',x=>body+=x);req.on('end',()=>{request=JSON.parse(body);res.setHeader('Content-Type','application/json');res.end(JSON.stringify({choices:[{message:{content:JSON.stringify(raw(3))}}]}));});});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  try { const grade=await gradeSample(sample(),{config:{...config,endpoint:`http://127.0.0.1:${server.address().port}/grade`},env});assert.equal(grade.status,'GRADED');assert.equal(request.messages.length,2); }
  finally {await new Promise(resolve=>server.close(resolve));}
});
test('calibration does not mix models or reuse duplicated inputs as thirty scenarios',()=>{
  const mixed=calibration();mixed.grades[0].model='other-model';assert.equal(calibrate(mixed).status,'INSUFFICIENT_DATA');
  const duplicated=calibration();for(const s of duplicated.samples)s.question='same';
  for(const r of duplicated.reviews)r.input_hash=hash(duplicated.samples.find(s=>s.case_id===r.case_id));
  for(const g of duplicated.grades)g.input_hash=hash(duplicated.samples.find(s=>s.case_id===g.case_id));
  assert.equal(calibrate(duplicated).distinct_inputs,1);assert.equal(calibrate(duplicated).status,'INSUFFICIENT_DATA');
});
test('CLI produces durable not-configured report and human template, refuses overwrite',async t=>{
  const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'grader-cli-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const input=path.join(dir,'input.json');fs.writeFileSync(input,JSON.stringify({samples:[sample()]}));
  const {main}=require('../tools/model-grader-cli');
  const out=path.join(dir,'graded');await main(['judge','--input',input,'--out',out]);
  const report=JSON.parse(fs.readFileSync(path.join(out,'result.json')));assert.equal(report.grades[0].status,'NOT_CONFIGURED');assert.match(fs.readFileSync(path.join(out,'report.md'),'utf8'),/未评分/);
  await assert.rejects(main(['judge','--input',input,'--out',out]),/ALREADY_EXISTS/);
  const review=path.join(dir,'review');await main(['review-template','--input',input,'--out',review]);assert.equal(JSON.parse(fs.readFileSync(path.join(review,'result.json'))).reviews[0].reviewers.length,2);
});
