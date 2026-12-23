'use strict';
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');
const { parseArgs } = require('node:util');
const { ROOT, readDocument, writeDocument, sha256File, hashDefinition } = require('../common');
const store = require('../output-store');
const state = require('../run-state');
const tasks = require('../test-task-state');
const { measure, withPerformance, analysis } = require('../execution-performance');
const { withRunBrowser } = require('../run-browser');
const { withToolBatch } = require('../tool-execution');
const today = () => new Date().toLocaleDateString('sv-SE',{timeZone:'Asia/Shanghai'});
const sorted = values => values.map(String).sort();
const fields = ['id','name','status','do_type','effective_book_ids','channel_prefix','pline_form','data_type'];
const mode = 'filter-only-no-media-account';

// A binding supplies scenario names, never historical accounts, rule IDs, URLs or scripts.
function bind(cases, plan) {
  assert.equal(plan.mode, mode);
  const ids = cases.map(c => c.case_id);
  assert.equal(new Set(ids).size, ids.length);
  assert.deepEqual(sorted([...Object.keys(plan.pages), ...plan.filters]), sorted(ids));
  assert(plan.clearAfterSave.every(id => plan.filters.includes(id)));
  const counts = {cases:cases.length, rounds:0, projects:0, rows:0};
  const jobs = cases.map(c => {
    const id = c.case_id, scenario = plan.pages[id] ?? 'filter';
    assert(/^[a-zA-Z0-9_-]+$/.test(id) && ['entry','dimensions','business','time','reset','filter'].includes(scenario));
    const rounds = c.metadata.rounds.map((r,i) => {
      assert(r.case_id === id && r.round === i+1 && r.expected.length && Array.isArray(r.selected));
      assert(['消耗','建议值'].includes(r.metric) && ['>=','<='].includes(r.op) && Number.isFinite(r.threshold));
      const aliases = r.inputs.map(x => x.alias);
      assert.equal(new Set(aliases).size, aliases.length);
      assert.deepEqual(sorted(aliases),sorted([...r.expected,...r.excluded]));
      counts.rounds++; counts.projects += aliases.length;
      counts.rows += r.inputs.reduce((n,x)=>n+1+Number(!!x.yesterday),0);
      const clearAfterSave = plan.clearAfterSave.includes(id);
      if (clearAfterSave) assert.equal(r.selected.length,0);
      return {...r,clearAfterSave,key:`${id}-${r.round}`};
    });
    assert.equal(rounds.length > 0, scenario === 'filter');
    return {c,scenario,rounds};
  });
  assert.deepEqual(counts,plan.expected);
  return jobs.sort((a,b)=>Number(!!a.rounds.length)-Number(!!b.rounds.length));
}

function prepare(parent, planFile) {
  const verified = require('./index').requireVerified('tt-control');
  assert(Object.hasOwn(store.registry().runs,parent));
  const previous = state.loadRun(store.runFile(parent));
  assert(previous.status==='completed' && !previous.cursor && previous.run_id===parent);
  const taskFile = store.taskFile(previous.test_task_id), task = tasks.loadTestTask(taskFile);
  assert(task.environment_ref==='market-admin-test' && task.actors.primary.account_profile==='market-admin-env');
  assert.equal(hashDefinition(tasks.taskDefinition(task)),previous.test_task_revision);
  assert.equal(task.definition_revision,previous.test_task_revision);
  const source = tasks.resolveCaseSource(task), item = store.owner(taskFile);
  const plan = readDocument(planFile);
  assert(item && store.owner(planFile)?.key===item.key && source.revision===plan.source_revision && source.revision===previous.case_source_revision);
  const selected = require('../case-source').selectCases(source,task.selection);
  assert.equal(selected.length,source.cases.length);
  assert(!require('../rule-trace').executionReview(source.metadata).blocked);
  for (const ref of source.metadata.sources) {
    assert.equal(path.basename(ref.name),ref.name);
    assert.equal(sha256File(path.resolve(path.dirname(source.file),'..',ref.name)),ref.sha256);
  }
  for (const c of selected) {
    assert.equal(require('../case-source').executableIssues(c).length,0);
    assert(!task.case_dispositions?.[c.case_id] || task.case_dispositions[c.case_id].disposition==='selected');
  }
  for (const cap of ['ui-write','db-read','test-data-create','direct-db-write']) {
    assert(task.execution_policy.allowed.includes(cap) && !task.execution_policy.forbidden?.includes(cap));
  }
  const jobs = bind(selected,plan);
  return {jobs,plan,taskFile,task,item,verified,parent,planFile};
}

function reconcile(completed, {rules,hits,cross,remaining,messages}, date) {
  assert.equal(remaining.length,0,'RESIDUAL_INPUT');
  assert.equal(messages.length,0,'NOTIFICATION_REVIEW_REQUIRED');
  assert.equal(rules.length,completed.length);
  assert.equal(new Set(completed.map(x=>String(x.id))).size,completed.length);
  for (const {id,name,expectedIds,account} of completed) {
    const rule = rules.find(r=>String(r.id)===String(id));
    assert(rule && rule.name===name && +rule.status===2 && +rule.do_type===1,'RULE_NOT_DISABLED');
    const results = hits.filter(h=>String(h.rule_id)===String(id));
    assert(results.every(h=>h.rule_name===name && String(h.account)===String(account) &&
      String(h.cdate).startsWith(date) && +h.do_type===1 && h.agent_user_name==='-1'),'RESULT_SCOPE_CHANGED');
    assert.deepEqual(sorted(results.map(h=>h.project_id)),sorted(expectedIds),'FINAL_SET_MISMATCH');
  }
  const key = h=>[h.rule_id,h.project_id,h.do_type].join(':');
  assert.deepEqual(sorted(cross.map(key)),sorted(hits.map(key)),'CROSS_RULE_HIT');
}

async function finalCheck(data, completed, date, dir) {
  const rule_id = completed.map(r=>r.id), project_id = completed.flatMap(r=>r.ids);
  assert.equal(new Set(project_id).size,project_id.length);
  const {query} = data;
  const snapshot = {
    rules:await query('ad_data_control_rule',fields,{id:rule_id}),
    hits:await query('ad_data_control_log',['rule_id','rule_name','project_id','account','agent_user_name','do_type','cdate'],{rule_id}),
    cross:await query('ad_data_control_log',['rule_id','project_id','do_type'],{project_id}),
    remaining:await query('ad_advertiser_hm_project_day',['project_id'],{project_id}),
    messages:await query('ad_ding_message',['id','status'],{biz_type:'autoControlNotify',cdate:date})
  };
  writeDocument(path.join(dir,'final-check.json'),snapshot);
  reconcile(completed,snapshot,date);
}

async function filterRound({ui,data,round,context,date,dir,audit,checkpoint}) {
  const {key} = round, name = 'QAF-'+randomBytes(8).toString('hex');
  const trigger = require('./tt-trigger');
  assert.equal(today(),date);
  round = {...round,name};
  await measure('data.prepare',()=>data.preview(round));
  await data.assertEmpty();
  const users = await data.query('sys_user',['id'],{name:'-1'});
  const accounts = await data.query('ad_account',['id'],{account:data.account});
  assert(!users.length && !accounts.length,'ISOLATION_LOST');
  fs.writeFileSync(path.join(dir,key+'.intent'),JSON.stringify({name,context}),{flag:'wx',flush:true});
  checkpoint('action_dispatched');
  let saved;
  try {
    saved = await measure('ui.configure',()=>ui.create({key,round,name,bookId:data.book_id,
      authorized:true,isolated:true,notificationsDisabled:true}),round.round);
    const ruleId = saved.id;
    const preview = await trigger.preview({context,ruleId});
    return await data.withRound(round, async ({ids,account,ownedRows,expectedIds,ruleId:readId})=>{
      assert.equal(String(readId),String(ruleId));
      const scope = {ruleName:name,bookId:data.book_id,channelPrefix:'CE',plineForm:'syhplay',account,
        projectIds:ids,expectedIds,businessDate:date,ownedRows};
      const ticket = await measure('dispatch.checked',()=>trigger.dispatch({context,ruleId,preview,scope}));
      audit('dispatch',{key,ruleId,directory:ticket.directory,operationIds:ticket.operationIds});
      const result = await measure('result.wait',()=>trigger.observe({ticket,windowMs:4000,timeoutMs:300000}));
      assert.deepEqual(sorted(result.rows.map(r=>r.project_id)),sorted(expectedIds));
      audit('observed',{key,ruleId,expectedIds,rows:result.rows,operationIds:result.operationIds});
      return {id:ruleId,name,ids,expectedIds,account,key,expected:round.expected,excluded:round.excluded,
        preview:store.rel(path.join(preview.directory,'receipt.json')),receipt:store.rel(path.join(ticket.directory,'receipt.json'))};
    });
  } finally {
    const id = saved?.id || audit.saved?.get(name);
    if (id) await measure('ui.disable',()=>ui.disable({id,name,key}));
  }
}

async function runCases(input, file, session) {
  const dir=path.dirname(file), date=today(), runId=state.loadRun(file).run_id;
  const page=session.page, completed=[], pending=[];
  page.setDefaultTimeout(10000);
  const {task,item,jobs}=input;
  let data,stop;
  for(const {c,scenario,rounds} of jobs) {
    const caseId=c.case_id;
    await withPerformance(dir,caseId,()=>measure('case.total',async()=>{
      const {attempt}=state.startAttempt(file,{caseId,actorIds:['primary'],evidenceMode:'live',
        capabilities:rounds.length?['ui-write','db-read','direct-db-write','test-data-create']:['ui-write']});
      const attemptId=attempt.attempt_id, folder=require('../output-report').attemptDir(file,c,1);
      fs.mkdirSync(folder,{recursive:true});
      const audit=(stage,fields={})=>{
        if(stage==='saved') audit.saved.set(fields.name,fields.id);
        fs.appendFileSync(path.join(folder,'chain.jsonl'),JSON.stringify({stage,at:new Date(),...fields})+'\n',{flush:true});
      };
      audit.saved=new Map();
      const result={caseId,attemptId,folder,rounds:[],outcome:'PASS',message:''};
      const checkpoint=checkpoint=>state.updateCheckpoint(file,{caseId,attemptId,checkpoint,stepIndex:result.rounds.length});
      try {
        if(stop) {result.outcome='BLOCKED';result.message='前序异常，禁止自动继续提交：'+stop;return;}
        const readRule=async name=>{
          const rows=await data.query('ad_data_control_rule',fields,{name});
          assert(rows.length<=1);return rows[0]??null;
        };
        const ui=require('./tt-page').createPage({page,dir:folder,audit,readRule});
        if(!rounds.length) {
          const evidence=await measure('ui.check',()=>ui.check({scenario,key:caseId}),1);
          audit('page-verified',{scenario,evidence});
          result.message='页面实测符合：'+c.expected;
        } else {
          data ??= await measure('data.baseline',()=>ui.chooseBaseline(selectable=>
            require('./tt-data').createTTData({date,runId,dir,mode},{selectable})));
          for(const round of rounds) {
            const context={requirement_dir:store.rel(path.resolve(ROOT,item.directory)),task_id:task.test_task_id,
              run_id:runId,case_id:caseId,step_id:round.key};
            const detail=await filterRound({ui,data,round,context,date,dir:folder,audit,checkpoint});
            result.rounds.push(detail);completed.push(detail);checkpoint('effect_confirmed');
          }
          result.message=result.rounds.map(r=>`${r.key}：仅命中 ${r.expected.join('、')}，无重复；规则已重开核对并停用`).join('；');
        }
      } catch(error) {
        const message=require('../output-report').clean(String(error.message)).slice(0,500);
        audit('failure',{message,operationIds:error.operationIds,reconcile:error.reconciliation_required,
          location:error.stack?.split('\n').filter(x=>x.includes('tt-')).slice(0,3)});
        result.uncertain=!!error.reconciliation_required || audit.saved.size>result.rounds.length;
        await page.screenshot({path:path.join(folder,'failure.png'),timeout:5000,
          mask:[page.locator('.el-table:visible,.avatar-container:visible,input[type=password]')]}).catch(()=>{});
        result.outcome=/REQUIRED|ISOLATION|UNAVAILABLE|DENIED/.test(message)?'BLOCKED':error.code==='ERR_ASSERTION'?'FAIL':'ERROR';
        result.message=message;
        if(rounds.length) stop=caseId;
      } finally {
        audit('case-end',{outcome:result.outcome});
        if(rounds.length && result.outcome==='PASS') pending.push(result);
        else finish(file,result);
        console.log(caseId,result.outcome==='PASS'&&rounds.length?'awaiting-final-check':result.outcome);
      }
    }));
  }
  if(pending.length) {
    let failure;
    try { await measure('result.reconcile',()=>finalCheck(data,completed,date,dir)); }
    catch(e) {failure=e.message.slice(0,250);}
    for(const result of pending) {
      if(failure) {result.outcome='ERROR';result.message='全量复查失败：'+failure;}
      finish(file,result);
    }
  }
}

function finish(file,{caseId,attemptId,folder,rounds,outcome,message,uncertain}) {
  const evidence=fs.readdirSync(folder).map(n=>store.rel(path.join(folder,n)));
  for(const r of rounds) evidence.push(r.preview,r.receipt,store.rel(path.join(path.dirname(file),'tt-data',r.key+'.json')));
  const snapshot=path.join(path.dirname(file),'final-check.json');
  if(rounds.length && fs.existsSync(snapshot)) evidence.push(store.rel(snapshot));
  state.finishAttempt(file,{caseId,attemptId,outcome,evidence,actual:{message,rounds,
    ...(rounds.length || uncertain ? {business_resources:{status:outcome==='PASS'?'cleaned':'reconcile-required',resources:[]}}:{})}});
}

async function execute(input) {
  const start=performance.now();
  const claim=input.planFile+'.claim';
  fs.writeFileSync(claim,JSON.stringify({at:new Date(),parent:input.parent}),{flag:'wx',flush:true});
  const {file,run}=state.createRun({taskFile:input.taskFile,kind:'regression',parentRunId:input.parent});
  console.log(JSON.stringify({file,run_id:run.run_id}));
  const dir=path.dirname(file);
  const recipients=['DINGTALK_REPORT_GROUP_ID','DINGTALK_REPORT_USER_ID','DINGTALK_REPORT_TO'].filter(k=>process.env[k]);
  writeDocument(path.join(dir,'binding.json'),{plan:input.plan,verified:input.verified,run_id:run.run_id,
    delivery:{recipients,unique:recipients.length===1,when:'after evidence and cleanup review'}});
  try {
    await withToolBatch(dir,()=>measure('run.execution',()=>withRunBrowser(async acquire=>{
      const browser=await acquire();
      const session=await measure('browser.login',()=>require('../market-session').internal(browser));
      try {await runCases(input,file,session);} finally {await session.context.close();}
    })),{refreshRequirement:false});
    state.completeRun(file);
  } catch(e) {
    if(['planned','running'].includes(state.loadRun(file).status)) state.interruptRun(file,'TT_CONTROL_REVIEW_REQUIRED');
    throw e;
  } finally {
    const report=require('../run-report').writeRunReport(file);
    const result={run_id:run.run_id,report,elapsed_ms:Math.round(performance.now()-start),
      summary:state.loadRun(file).summary,performance:analysis(dir)};
    writeDocument(path.join(dir,'execution-timing.json'),result);
    console.log(JSON.stringify({report,elapsed_ms:result.elapsed_ms,counts:result.summary.counts}));
  }
}

async function main() {
  const {values}=parseArgs({options:{parent:{type:'string'},plan:{type:'string'},execute:{type:'boolean'}}});
  const input=prepare(values.parent,require('../common').resolveProjectPath(values.plan));
  if(!values.execute) return console.log(JSON.stringify(input.plan.expected));
  require('../integrations/tapd').loadEnvFile();
  await execute(input);
}
if(require.main===module) main().catch(e=>{console.error(e.message.slice(0,350));process.exitCode=1;});
module.exports={bind,reconcile};
