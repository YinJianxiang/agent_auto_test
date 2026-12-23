'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {randomUUID}=require('node:crypto');
const store=require('../tools/output-store');
const {hashDefinition,sha256File,writeDocument}=require('../tools/common');
const index=require('../tools/capabilities');

function fixture() {
  assert.notEqual(store.OUTPUT,path.join(store.ROOT,'output'));
  const id=randomUUID(), item=store.requirement({key:'SIM-'+id,title:'测试能力识别'});
  const source=store.area(item,'cases','v001','inventory.json');
  const runFile=store.area(item,'runs','simulation','run.yaml');
  const taskFile=store.area(item,'analysis','task.json');
  const cases=['A','B'].map(case_id=>({case_id,actions:[{action:'goto',url:'private-url'},{action:'expect-text',text:'private-text'}]}));
  writeDocument(source,{cases});
  const task={test_task_id:id,case_source:{kind:'file',ref:source,revision:'sha256:'+sha256File(source)},selection:{mode:'all'}};
  task.definition_revision=hashDefinition(require('../tools/test-task-state').taskDefinition(task));
  writeDocument(taskFile,task);
  const run={run_id:id,test_task_id:id,status:'completed',test_task_revision:task.definition_revision,case_source_revision:task.case_source.revision,
    summary:{total:2,counts:{PASS:2},case_outcomes:{A:'PASS',B:'PASS'},outcome:'PASS',all_finished:true,cleanup_status:'cleaned',resource_cleanup_status:'cleaned'},results:{}};
  for (const c of cases) {
    const ref=store.area(item,'analysis',c.case_id+'.json');
    writeDocument(ref,{value:'secret'});
    const attempt={outcome:'PASS',completed_at:new Date().toISOString(),checkpoint:'effect_confirmed',evidence_mode:'live',evidence:[ref],
      actual:{action_results:c.actions.map((a,index)=>({action:a.action,index,execution_status:'passed',action_revision:hashDefinition(a)}))}};
    run.results[c.case_id]={attempts:[attempt]};
  }
  writeDocument(runFile,run); store.register('tasks',id,taskFile); store.register('runs',id,runFile);
  return {id,run,runFile,source,item};
}

test('shape extraction omits all values, refuses mock or incomplete evidence and changed revisions',()=>{
  const {run,id,runFile,source}=fixture();
  const result=index.scan(id);
  assert.deepEqual(result.shapes,[{operations:'goto → expect-text',count:2}]);
  assert.equal(result.id,null);
  assert.doesNotMatch(JSON.stringify(result),/secret|private-|inventory|simulation/);
  const a=run.results.A.attempts[0];
  a.evidence_mode='frontend-mock'; writeDocument(runFile,run); assert.throws(()=>index.scan(id),/EVIDENCE_INVALID/);
  a.evidence_mode='live'; a.actual.action_results[0].execution_status='failed'; writeDocument(runFile,run);
  assert.throws(()=>index.scan(id),/EVIDENCE_INVALID/);
  fs.appendFileSync(source,' '); assert.throws(()=>index.scan(id),/DIGEST_MISMATCH/);
});

test('historical dispatch alone does not verify a chain; observed targets, receipts and cleanup required',()=>{
  const {run,id,runFile,item}=fixture();
  const rows=[];
  for (const [caseId,result] of Object.entries(run.results)) {
    const dir=store.area(item,'analysis','sim-'+caseId), ref=name=>path.join(dir,name);
    const a=result.attempts[0];
    a.actual={business_resources:{status:'cleaned'}};
    a.evidence=[ref('verified.json'),ref('form.json'),ref('events.jsonl'),ref('receipt.json')];
    fs.mkdirSync(dir,{recursive:true});
    fs.writeFileSync(ref('proof.png'),'simulated');
    const shot={file:'proof.png',sha256:sha256File(ref('proof.png'))};
    const row={rule_id:caseId,project_id:'private-project',do_type:2}; rows.push(row);
    writeDocument(a.evidence[0],{clean:{rows:[]},messages:{rows:[]},rules:{rows:[{id:caseId,status:2}]},hits:{rows:[row]},cross:{rows:[row]}});
    writeDocument(a.evidence[1],{run_id:id,case_id:caseId,status:'PASS',key:'events',attemptedWrites:[],actionScreenshot:shot,conditionScreenshot:shot});
    const stages=['confirm-intent','save-response','saved','config','reopened','trigger-preview','insert-intent','insert','owned',
      'readback-ok','dispatch-intent','dispatch','records','final','disable-intent','disabled','cleanup','cleaned'];
    fs.writeFileSync(a.evidence[2],stages.map(stage=>JSON.stringify({stage,id:caseId,status:'SUCCEEDED',code:200,dir,count:1,final:[row]})).join('\n'));
    writeDocument(a.evidence[3],{operation:'trigger_bytedance_data_control',dry_run:false,ok:true,request_count:1,reconciliation_required:false,rule_ids:[caseId]});
    writeDocument(ref('invocation.json'),{status:'SUCCEEDED',tool:'bytedance-control-trigger',context:{case_id:caseId},
      artifacts:[{file:'receipt.json',sha256:sha256File(a.evidence[3])}]});
  }
  writeDocument(runFile,run);
  const candidate=index.scan(id);
  assert.equal(candidate.id,'tt-control'); assert.equal(candidate.status,'candidate');
  assert.doesNotMatch(JSON.stringify(candidate),/private-project/);
  assert.throws(()=>index.requireVerified(candidate.id),/NOT_VERIFIED/);
  const [verified,,,receipt]=run.results.A.attempts[0].evidence;
  const value=JSON.parse(fs.readFileSync(verified));
  value.cross.rows=[];writeDocument(verified,value); assert.throws(()=>index.scan(id),/EVIDENCE_INVALID/);
  value.cross.rows=[rows[0]];value.clean.rows=[rows[0]];writeDocument(verified,value); assert.throws(()=>index.scan(id),/EVIDENCE_INVALID/);
  value.clean.rows=[];writeDocument(verified,value);fs.appendFileSync(receipt,' ');assert.throws(()=>index.scan(id),/DIGEST_MISMATCH/);
});

test('agent next recommends only current approved capabilities and never executes one on discovery',()=>{
  const {item}=fixture();
  const workflow=store.area(item,'analysis','workflow.json');
  writeDocument(workflow,{workflow_id:'W',workflow_version:1,goal:'头条管控',artifacts:{}});
  const next=require('../tools/agent-workflow').nextStep(workflow);
  assert.equal(next.stage,'fetch');
  assert.deepEqual(next.capability_context.preferred,[]);
  assert.equal(next.capability_context.unavailable[0].id,'tt-control');
  assert.deepEqual(index.search('快手管控').unavailable,[]);
  assert.throws(()=>index.invalidate('unknown'),/REASON_REQUIRED/);
  index.invalidate('page');
  assert.throws(()=>index.requireVerified('tt-control'),/NOT_VERIFIED/);
});

test('prose only retrieves candidates, regardless of actions or negation',()=>{
  const base='头条管控无收件人预警筛选';
  const candidate=index.search('tt-control');
  assert.deepEqual(candidate.preferred,[]);
  assert.equal(candidate.unavailable[0].status,'candidate');
  for(const action of ['禁止通知','停止投放','修改预算','追加预算','指定收件人','不发送通知，无真实媒体动作']) {
    assert.deepEqual(index.search(base+'，'+action),candidate);
  }
});

const filter={id:'A',module:'control',media:'bytedance',business_line:['syhplay'],objects:['project'],
  features:['warning_filter','no_recipient'],actions:['filter'],excluded_actions:['notify','real_delivery'],
  basis:'explicit',evidence_refs:['reviewed-rule-A']};

test('each scenario has independent fit, gaps and reusable steps; full still needs verification',()=>{
  const extras=['stop_delivery','modify_budget','append_budget','specify_recipient','notify','real_delivery'];
  const scenarios=[filter,...extras.map(action=>({...filter,id:action,actions:['filter',action],excluded_actions:[]})),
    {...filter,id:'B',media:'kuaishou'},{...filter,id:'C',actions:['stop_delivery']},
    {...filter,id:'D',excluded_actions:['real_delivery']},{...filter,id:'E',business_line:['other']}];
  const result=index.search({scenarios});
  assert.deepEqual(result.preferred,[]);
  assert.deepEqual(result.scenarios.map(row=>row.scenario_id),scenarios.map(s=>s.id));
  const [first,...rest]=result.scenarios;
  assert.equal(first.fit,'full');
  assert.equal(first.status,'review-required');
  assert.deepEqual(first.uncovered,[]);
  assert.deepEqual(result.unavailable[0].coverage.required_exclusions,['notify','real_delivery']);
  for (const [i,action] of extras.entries()) {
    assert.equal(rest[i].fit,'partial');
    assert.ok(rest[i].uncovered.includes('actions:'+action));
    assert.match(rest[i].reusable_steps.join(' '),/无收件人项目预警筛选/);
  }
  assert.deepEqual(rest.slice(extras.length).map(row=>row.fit),['not-applicable','not-applicable','insufficient','not-applicable']);
  assert.ok(rest.at(-2).uncovered.includes('excluded_actions:notify'));
  assert.doesNotMatch(JSON.stringify(result),/reviewed-rule-A/);
});

test('missing scope, inferred information and unsupported features never promote a capability',()=>{
  for (const diff of [{business_line:[]},{basis:'inferred'},{basis:'unknown'},{evidence_refs:[]},{features:['warning_filter']},
    {excluded_actions:['notify']},{actions:'filter'},{objects:[]},{media:'unknown'}]) {
    const result=index.search({scenarios:[{...filter,...diff}]});
    assert.equal(result.scenarios[0].fit,'insufficient');
    assert.deepEqual(result.preferred,[]);
  }
  const result=index.search({scenarios:[{...filter,features:['warning_filter','specify_recipient']}]});
  assert.equal(result.scenarios[0].fit,'partial');
  assert.ok(result.scenarios[0].uncovered.includes('features:specify_recipient'));
});

test('capability labels use exact aliases on both sides without guessing unknown actions',()=>{
  const fit=s=>index.search({scenarios:[{...filter,...s}]}).scenarios[0].fit;
  assert.equal(fit({objects:['项目'],actions:['筛选'],excluded_actions:['发送通知','真实投放']}),'full');
  assert.equal(fit({actions:['filtering','暂停投放']}),'partial');
  assert.equal(fit({actions:['筛选并通知']}),'not-applicable');
  assert.equal(fit({excluded_actions:['筛选','notify','real_delivery']}),'not-applicable');
});
