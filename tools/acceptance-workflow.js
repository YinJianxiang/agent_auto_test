'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {execFile}=require('node:child_process');
const {ROOT,readDocument,writeDocument,sha256File,hashDefinition}=require('./common');
const {parseTapdStoryRef,toLongId}=require('./integrations/tapd');
const {loadCaseSource,selectCases}=require('./case-source');
const {runDws}=require('./integrations/dws');
const {receipt,portableReport}=require('./dingtalk-report');
const surface='acceptance-confirmation';
const code=error=>/^[A-Z_]+/.exec(error.message || '')?.[0] || 'ACCEPTANCE_OPERATION_FAILED';
const {resolve}=require('./output-store');
const ref=file=>({file:resolve(file),sha256:sha256File(file)});
function verify(item){const file=require('./common').resolveProjectPath(item.file);if(sha256File(file)!==item.sha256)throw Error('ACCEPTANCE_EVIDENCE_CHANGED');return /\.(json|ya?ml)$/i.test(file)?readDocument(file):fs.readFileSync(file);}
function lock(file){fs.mkdirSync(path.dirname(file),{recursive:true});let fd;try{fd=fs.openSync(file+'.lock','wx');}catch{throw Error('ACCEPTANCE_BUSY_OR_INTERRUPTED');}return()=>{fs.closeSync(fd);fs.unlinkSync(file+'.lock');};}
const adapters={
  tapd:request=>new Promise((resolve,reject)=>{
    const child=execFile(process.env.PYTHON || 'python',[path.join(ROOT,'tools/tapd-acceptance.py')],{cwd:ROOT,env:{...process.env,PYTHONIOENCODING:'utf-8',TAPD_HTTP_RETRIES:'1'},windowsHide:true,maxBuffer:16*1024*1024,timeout:180000},(error,stdout)=>{try{const value=JSON.parse(stdout);if(error || value.error)throw Error();resolve(value);}catch{reject(Error('TAPD_ACCEPTANCE_OPERATION_FAILED'));}});
    child.stdin.end(JSON.stringify(request));
  }),
  next:file=>require('./agent-workflow').nextStep(file),
  execute:file=>require('./agent-workflow').executeWorkflow(file),
  summarize:file=>require('./run-state').summarizeRun(require('./run-state').loadRun(file)),
  dws:runDws,
};
async function init(file,query,options={}){
  file=resolve(file);const release=lock(file);try{
    if(fs.existsSync(file))throw Error('ACCEPTANCE_EXISTS');
    const parsed=parseTapdStoryRef(query),workspace=parsed.workspaceId || (options.env || process.env).TAPD_WORKSPACE_ID;
    if(!/^\d+$/.test(workspace || ''))throw Error('TAPD_WORKSPACE_REQUIRED');
    const found=await (options.tapd || adapters.tapd)({operation:'search',workspace_id:workspace,...(parsed.storyId?{id:toLongId(parsed.storyId,workspace)}:/^\d+$/.test(query)?{id:toLongId(query,workspace)}:{query})});
    if(!found.complete)throw Error('REQUIREMENT_SEARCH_INCOMPLETE');
    const exact=found.candidates.filter(c=>c.name===query || parsed.storyId && c.id===toLongId(parsed.storyId,workspace) || /^\d+$/.test(query) && c.id===toLongId(query,workspace));
    const chosen=exact.length===1?exact[0]:null;
    const state={version:1,id:crypto.randomUUID(),query,candidates:found.candidates,story:chosen,status:chosen?'awaiting-plan':found.candidates.length?'awaiting-requirement-choice':'requirement-not-found',created_at:new Date().toISOString()};
    writeDocument(file,state);return state;
  }finally{release();}
}
function choose(file,id){file=resolve(file);const release=lock(file);try{const s=readDocument(file);if(s.status!=='awaiting-requirement-choice')throw Error('REQUIREMENT_CHOICE_NOT_ALLOWED');const candidates=s.candidates.filter(c=>c.id===id);if(candidates.length!==1)throw Error('REQUIREMENT_CHOICE_INVALID');s.story=candidates[0];s.status='awaiting-plan';writeDocument(file,s);return s;}finally{release();}}
function workflowContext(file,story,source,expectedIds){
  const workflow=readDocument(file),p=parseTapdStoryRef(workflow.requirement_url || '');
  if(p.workspaceId!==story.workspace_id || toLongId(p.storyId,p.workspaceId)!==story.id)throw Error('ACCEPTANCE_REQUIREMENT_MISMATCH');
  if(!workflow.artifacts?.run || !workflow.artifacts?.task || !workflow.artifacts?.bound)throw Error('ACCEPTANCE_PREPARED_WORKFLOW_REQUIRED');
  if('sha256:'+sha256File(workflow.artifacts.bound.file)!==source.revision)throw Error('ACCEPTANCE_CASE_SOURCE_MISMATCH');
  const task=readDocument(workflow.artifacts.task.file),run=readDocument(workflow.artifacts.run.file);
  const ids=selectCases(source,task.selection).map(c=>c.case_id).sort();
  if(JSON.stringify(ids)!==JSON.stringify([...expectedIds].sort()) || run.test_task_id!==task.test_task_id || run.status!=='planned')throw Error('ACCEPTANCE_SELECTION_MISMATCH');
  return {file:resolve(file),definition:ref(file),run_file:resolve(workflow.artifacts.run.file),task:ref(workflow.artifacts.task.file)};
}
function bind(file,planFile){file=resolve(file);const release=lock(file);try{
  const s=readDocument(file),p=readDocument(planFile);if(s.status!=='awaiting-plan')throw Error('ACCEPTANCE_PLAN_NOT_ALLOWED');
  const source=loadCaseSource(p.case_source);
  if(p.source_revision!==source.revision || !p.reviewer || !Array.isArray(p.classification))throw Error('ACCEPTANCE_CLASSIFICATION_REVIEW_REQUIRED');
  const all=source.cases.map(c=>c.case_id),seen=new Set(),smoke=[];
  for(const c of p.classification){if(!all.includes(c.case_id) || seen.has(c.case_id) || !['smoke','regression'].includes(c.suite) || !c.reason)throw Error('ACCEPTANCE_CLASSIFICATION_INVALID');seen.add(c.case_id);if(c.suite==='smoke')smoke.push(c.case_id);}
  if(seen.size!==all.length || !smoke.length || new Set(all).size!==all.length)throw Error('ACCEPTANCE_CLASSIFICATION_INCOMPLETE');
  if(resolve(p.smoke_workflow)===resolve(p.full_workflow))throw Error('ACCEPTANCE_SEPARATE_RUNS_REQUIRED');
  s.plan=ref(planFile);s.source=ref(source.file);s.smoke=workflowContext(p.smoke_workflow,s.story,source,smoke);s.full=workflowContext(p.full_workflow,s.story,source,all);
  s.status='ready-smoke';writeDocument(file,s);return s;
}finally{release();}}
function allPassed(summary){return summary.total>0 && summary.outcome==='PASS' && summary.counts.PASS===summary.total && Object.entries(summary.counts).every(([name,count])=>name==='PASS' || count===0);}
async function execute(file,options={}){file=resolve(file);const release=lock(file),a={...adapters,...options};try{
  const s=readDocument(file);if(s.status!=='ready-smoke')throw Error('ACCEPTANCE_NOT_READY_OR_ALREADY_DISPATCHED');
  verify(s.plan);verify(s.source);
  for(const stage of ['smoke','full']){
    const context=s[stage];verify(context.definition);verify(context.task);
    if(a.next(context.file).status!=='EXECUTION_READY')throw Error('ACCEPTANCE_PREFLIGHT_REQUIRED');
    s.status='running-'+stage;s.current_stage=stage;writeDocument(file,s);
    try{await a.execute(context.file);}catch(error){s.execution_error=code(error);}
    let summary;try{summary=a.summarize(context.run_file);}catch{summary={outcome:'ERROR',total:0,counts:{}};}
    s[stage].result=summary;s[stage].run=ref(context.run_file);
    if(s.execution_error || !allPassed(summary)){
      s.status='awaiting-diagnosis';writeDocument(file,s);return s;
    }
  }
  s.status='finished-passed';s.finished_at=new Date().toISOString();writeDocument(file,s);return s;
}finally{release();}}
function review(file,reviewFile){file=resolve(file);const release=lock(file);try{
  const s=readDocument(file);if(s.status!=='awaiting-diagnosis')throw Error('ACCEPTANCE_DIAGNOSIS_NOT_ALLOWED');
  const stage=s[s.current_stage],run=verify(stage.run),diagnosis=readDocument(reviewFile);
  if(!diagnosis.reviewer || diagnosis.run_sha256!==stage.run.sha256 || !Array.isArray(diagnosis.findings))throw Error('ACCEPTANCE_CURRENT_DIAGNOSIS_REQUIRED');
  verify(s.source);verify(s.plan);
  const source=loadCaseSource(s.source.file),task=verify(stage.task),selected=selectCases(source,task.selection);
  const failures=selected.filter(c=>stage.result.case_outcomes?.[c.case_id]!=='PASS');
  if(!failures.length && !s.execution_error)throw Error('ACCEPTANCE_NO_FAILED_CASES');
  if(new Set(diagnosis.findings.map(f=>f.case_id)).size!==diagnosis.findings.length || !failures.every(c=>diagnosis.findings.some(f=>f.case_id===c.case_id)) || diagnosis.findings.some(f=>!failures.some(c=>c.case_id===f.case_id)))throw Error('ACCEPTANCE_FAILURE_DIAGNOSIS_INCOMPLETE');
  const issues=[],lines=[`# ${s.story.name}：问题确认文档`,'',`阶段：${s.current_stage==='smoke'?'冒烟':'全量'}。后续测试已停止。`,''];
  for(const f of diagnosis.findings){
    if(!['product-defect','environment','test-data','automation','unverified'].includes(f.classification) || !f.expected || !f.actual || !f.reason || !Array.isArray(f.evidence) || !f.evidence.length)throw Error('ACCEPTANCE_FINDING_INCOMPLETE');
    for(const e of f.evidence)verify({...e,file:e.file});
    const c=failures.find(c=>c.case_id===f.case_id),attempt=run.results?.[f.case_id]?.attempts?.at(-1);
    if(f.classification==='product-defect'){
      if(attempt?.outcome!=='FAIL' || ['navigation','page-ready','cleanup'].includes(attempt.actual?.failure_phase) || !f.bug?.title || !f.bug?.description || !f.bug?.module || !f.bug?.priority || !f.bug?.severity)throw Error('ACCEPTANCE_PRODUCT_DEFECT_NOT_REVIEWED');
      const marker='[AUTO-'+hashDefinition([s.story.id,f.case_id,f.bug.title]).slice(-16)+']';
      const payload={...f.bug,workspace_id:s.story.workspace_id,title:marker+' '+f.bug.title};
      issues.push({case_id:f.case_id,payload,marker,attachments:f.evidence.filter(e=>/\.(png|jpg|jpeg|webp|log|txt|mp4)$/i.test(e.file)).map(ref=>resolve(ref.file))});
    }
    else if(f.bug)throw Error('ACCEPTANCE_NONPRODUCT_BUG_NOT_ALLOWED');
    lines.push(`## ${c.title}`,`分类：${f.classification}`,'',`测试步骤：${c.steps.join(' → ')}`,'',`预期：${f.expected}`,'',`实际：${f.actual}`,'',`诊断：${f.reason}`,'');
    if(f.bug)lines.push('拟提交字段：','```json',JSON.stringify(issues.at(-1).payload,null,2),'```','');
    for(const e of f.evidence)if(/\.(png|jpe?g|webp)$/i.test(e.file))lines.push(`[截图](<${path.relative(path.dirname(file),resolve(e.file)).split(path.sep).map(encodeURIComponent).join('/')}>)`,'');
  }
  const md=path.join(path.dirname(file),'issues.md');require('./atomic-write').atomicWrite(md,lines.join('\n'));
  const html=path.join(path.dirname(file),'issues.html');require('./atomic-write').atomicWrite(html,portableReport(md));
  s.confirmation={review:ref(reviewFile),run:stage.run,evidence:diagnosis.findings.flatMap(f=>f.evidence),document:ref(html),issues,tapd_api_base:process.env.TAPD_API_BASE_URL || 'https://api.tapd.cn'};
  s.confirmation.revision=hashDefinition(s.confirmation);s.status='ready-confirmation';writeDocument(file,s);return s;
}finally{release();}}
function confirmationValid(c){verify(c.review);verify(c.run);verify(c.document);for(const e of c.evidence)verify(e);const {revision,...body}=c;if(hashDefinition(body)!==revision)throw Error('ACCEPTANCE_CONFIRMATION_CHANGED');}
async function requestConfirmation(file,options={}){file=resolve(file);const release=lock(file),call=options.dws || adapters.dws,env=options.env || process.env;try{
  const s=readDocument(file);if(s.status!=='ready-confirmation')throw Error('ACCEPTANCE_CONFIRMATION_NOT_READY');confirmationValid(s.confirmation);
  const profile=env.DINGTALK_CLI_PROFILE,conversation=env.DINGTALK_CONFIRM_CONVERSATION_ID,operator=env.DINGTALK_CONFIRM_OPERATOR_OPEN_ID;
  if(!profile || !conversation || !operator)throw Error('ACCEPTANCE_CARD_TARGET_REQUIRED');
  const revision=s.confirmation.revision,nonce=crypto.randomUUID(),sid=surface+'-'+nonce;
  s.card={profile,conversation,operator,revision,nonce,surface:sid,created_at:Date.now()};s.status='sending-confirmation';writeDocument(file,s);
  const docResult=receipt(await call(['chat','+messages-send','--as','user','--group',conversation,'--file',path.relative(ROOT,resolve(s.confirmation.document.file)),'--idempotency-key',nonce+'-document','--yes'],{profile}));
  if(docResult.openTaskId){const checked=receipt(await call(['chat','+messages-query-send-status','--open-task-id',docResult.openTaskId],{profile}));if(checked.status!=='delivered')throw Error('ACCEPTANCE_DOCUMENT_DELIVERY_UNKNOWN');}
  else if(docResult.status!=='delivered')throw Error('ACCEPTANCE_DOCUMENT_DELIVERY_UNKNOWN');
  const action=choice=>({event:{name:'acceptance_decision',context:{flow:s.id,revision,nonce,choice}}});
  const messages=[{version:'v1.0',createSurface:{surfaceId:sid,catalogId:'https://dingtalk.com/card/a2ui/catalogs/public/catalog.json'}},{version:'v1.0',updateDataModel:{surfaceId:sid,path:'/',value:{}}},{version:'v1.0',updateComponents:{surfaceId:sid,components:[{id:'root',component:'Column',children:['title','summary','yes','no','status']},{id:'title',component:'Text',text:s.story.name+'：测试问题确认'},{id:'summary',component:'Text',text:`请先查看问题文档。确认将提交 ${s.confirmation.issues.length} 个TAPD缺陷；不确认则不提单。两种选择都会结束本轮，不自动重测。`},{id:'yes',component:'Button',child:'yesText',action:action('confirm')},{id:'yesText',component:'Text',text:'确认并提交'},{id:'no',component:'Button',child:'noText',action:action('reject')},{id:'noText',component:'Text',text:'不确认，结束测试'},{id:'status',component:'Text',text:'等待你本人确认。'}]}}];
  const cardFile=path.join(path.dirname(file),'confirmation-card.json');writeDocument(cardFile,messages);
  const lint=await call(['aicard','lint','--file',cardFile,'--preflight','new-card'],{profile});
  if(lint.data?.valid!==true || lint.data?.preflight?.valid!==true)throw Error('ACCEPTANCE_CARD_VALIDATION_FAILED');
  const result=await call(['chat','message','send-a2ui-card','--conversation-id',conversation,'--content',JSON.stringify(messages.map(m=>JSON.stringify(m)))],{profile});
  const biz=result.result?.bizId || result.data?.bizId || result.bizId;
  if(!biz)throw Error('ACCEPTANCE_CARD_DELIVERY_UNKNOWN');
  s.card.biz_id=biz;s.status='awaiting-confirmation';writeDocument(file,s);
  await call(['chat','message','update-a2ui-card','--biz-id',biz,'--flow-status','FINISH','--content',JSON.stringify([JSON.stringify({version:'v1.0',updateComponents:{surfaceId:sid,components:[{id:'status',component:'Text',text:'请查看附件后选择；本轮测试已暂停。'}]}})])],{profile});
  return s;
}finally{release();}}
async function handleEvent(file,event,options={}){file=resolve(file);const release=lock(file),a={...adapters,...options};try{
  const s=readDocument(file),b=event.payload?.body,action=b?.a2uiEvent?.action,context=action?.context;
  if(s.status!=='awaiting-confirmation')return {status:'ignored'};
  if(event.type!=='user_card_action_triggered' || !event.event_id || b.bizInfoDTO?.bizId!==s.card.biz_id || b.operatorDTO?.openDingTalkId!==s.card.operator || b.conversationContextDTO?.openConversationId!==s.card.conversation || action.name!=='acceptance_decision' || action.surfaceId!==s.card.surface || context?.flow!==s.id || context.revision!==s.card.revision || context.nonce!==s.card.nonce || !['confirm','reject'].includes(context.choice))return {status:'ignored'};
  if(action.sourceComponentId!==(context.choice==='confirm'?'yes':'no'))return {status:'ignored'};
  if(!Number.isSafeInteger(b.triggerTimestamp) || b.triggerTimestamp<s.card.created_at || b.triggerTimestamp>Date.now()+60000 || Date.now()-s.card.created_at>86400000)throw Error('ACCEPTANCE_CARD_EXPIRED');
  confirmationValid(s.confirmation);if(s.confirmation.revision!==s.card.revision)throw Error('ACCEPTANCE_CONFIRMATION_CHANGED');if(s.confirmation.tapd_api_base!==(process.env.TAPD_API_BASE_URL || 'https://api.tapd.cn'))throw Error('ACCEPTANCE_TAPD_TARGET_CHANGED');s.decision={choice:context.choice,event_id:event.event_id,operator:s.card.operator,at:new Date().toISOString()};
  s.status=context.choice==='reject'?'finished-rejected':'submitting';s.finished_at=new Date().toISOString();writeDocument(file,s);
  if(context.choice==='confirm'){
    s.submissions=[];
    for(const issue of s.confirmation.issues){
      const result={case_id:issue.case_id,status:'submitting'};s.submissions.push(result);writeDocument(file,s);
      try{Object.assign(result,await a.tapd({operation:'submit',workspace_id:s.story.workspace_id,story_id:s.story.id,...issue,attachments:issue.attachments.map(file=>resolve(file))}),{status:'submitted'});}catch(error){result.status='unknown';result.code=code(error);writeDocument(file,s);break;}
      writeDocument(file,s);
    }
    s.status=s.submissions.some(r=>r.status!=='submitted')?'finished-submission-review':'finished-confirmed';writeDocument(file,s);
  }
  const message=context.choice==='reject'?'你已选择不确认，本轮测试已结束，未提交缺陷。':`本轮已结束。${s.submissions.map(r=>r.url ? r.url+(r.failures?.length?'（附件或需求关联未完成，需核对）':'') : '提交结果待核对，未自动重试').join('\n') || '没有需要提交的产品缺陷。'}`;
  try{await a.dws(['chat','message','update-a2ui-card','--biz-id',s.card.biz_id,'--flow-status','FINISH','--content',JSON.stringify([JSON.stringify({version:'v1.0',updateComponents:{surfaceId:s.card.surface,components:[{id:'root',component:'Column',children:['done']},{id:'done',component:'Text',text:message}]}})])],{profile:s.card.profile});s.card.final_update='accepted';}catch{s.card.final_update='unknown';}
  writeDocument(file,s);return s;
}finally{release();}}
module.exports={init,choose,bind,execute,review,requestConfirmation,handleEvent,allPassed,adapters};
