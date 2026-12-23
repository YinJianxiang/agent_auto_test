'use strict';
const fs=require('node:fs'),path=require('node:path');
const {readDocument,writeDocument,sha256File,id}=require('./common');
const {resolveProjectPath: own, artifactReferences} = require('./common');
const active=file=>own(file)+'.dispatch.json';
function reserve(file,state,provider,cases,{knowledge_context,reviewed_conclusions}={}) {
  file=own(file);
  if(fs.existsSync(active(file)))throw Error('DISPATCH_ALREADY_PENDING');
  const dispatch_id=id('DISPATCH'),dir=path.join(path.dirname(file),'execution-agents',dispatch_id);
  fs.mkdirSync(dir,{recursive:true});
  const refs=artifactReferences(state.artifacts),run=readDocument(refs.run.file);
  const packet={version:1,dispatch_id,provider,workflow_id:state.workflow_id,workflow:file,
    workflow_revision:sha256File(file),run_id:run.run_id,run_revision:sha256File(refs.run.file),
    task_id:refs.task.test_task_id,task_revision:refs.task.definition_revision,
    knowledge_context,reviewed_conclusions,
    case_revision:refs.bound.sha256,preflight:artifactReferences({ref:state.preflight}).ref,goal:state.goal,
    sources:{task:refs.task.file,bound:refs.bound.file,run:refs.run.file,preparation:refs.preparation},
    cases:cases.map(c=>({case_id:c.case_id,title:c.title,expected:c.expected,
      steps:c.test_design?.steps || c.steps,prior_attempts:(run.results?.[c.case_id]?.attempts||[]).map(a=>a.attempt_id)})),
    policy:{allow_replay:false,allow_edit:false,stop_on_uncertain_write:true}};
  const packetFile=path.join(dir,'task.json');
  writeDocument(packetFile,packet);
  const binding={dispatch_id,packet:packetFile,packet_sha256:sha256File(packetFile)};
  fs.writeFileSync(active(file),JSON.stringify(binding),{flag:'wx'});
  return binding;
}
function claim(file,dispatchId) {
  if(!fs.existsSync(active(file))){
    if(dispatchId)throw Error('DISPATCH_EXPIRED');
    return {};
  }
  const b=readDocument(active(file));
  b.packet=own(b.packet);
  if(!dispatchId||dispatchId!==b.dispatch_id||sha256File(b.packet)!==b.packet_sha256)throw Error('DISPATCH_MISMATCH');
  const p=readDocument(b.packet);
  if(fs.existsSync(b.packet+'.cancelled'))throw Error('DISPATCH_EXPIRED');
  if(own(p.workflow)!==own(file)||p.workflow_revision!==sha256File(file)||p.run_revision!==sha256File(p.sources.run))throw Error('DISPATCH_STALE');
  fs.writeFileSync(b.packet+'.claim',String(process.pid),{flag:'wx'});
  return b;
}
function verify(file,b) {
  b={...b,packet:own(b.packet)};
  if(sha256File(b.packet)!==b.packet_sha256)throw Error('DISPATCH_PACKET_CHANGED');
  const p=readDocument(b.packet),s=readDocument(file),e=s.execution,r=readDocument(p.sources.run);
  if(!fs.existsSync(b.packet+'.claim')||p.workflow_id!==s.workflow_id||p.dispatch_id!==b.dispatch_id||
    e?.dispatch_id!==b.dispatch_id||e.packet_sha256!==b.packet_sha256||e.run_id!==p.run_id||
    r.run_id!==p.run_id||r.test_task_id!==p.task_id||r.test_task_revision!==p.task_revision||
    r.case_source_revision!=='sha256:'+p.case_revision||sha256File(p.sources.bound)!==p.case_revision||
    r.status!=='completed'||r.cursor?.reconcile_required||!e.result||sha256File(e.result.file)!==e.result.sha256)
    throw Error('DISPATCH_EVIDENCE_MISMATCH');
  const attempts=p.cases.map(c=>{
    const a=r.results?.[c.case_id]?.attempts?.at(-1);
    if(!a?.attempt_id||!a.completed_at||c.prior_attempts.includes(a.attempt_id))throw Error('DISPATCH_ATTEMPT_MISSING');
    return {case_id:c.case_id,attempt_id:a.attempt_id,outcome:a.outcome};
  });
  return {...b,workflow_id:p.workflow_id,run_id:p.run_id,case_revision:p.case_revision,
    run_revision:sha256File(p.sources.run),result:{...e.result,file:own(e.result.file)},attempts};
}
function finish(file,b) {
  if(readDocument(active(file)).dispatch_id!==b.dispatch_id)throw Error('DISPATCH_MISMATCH');
  fs.unlinkSync(active(file));
}
module.exports={reserve,claim,verify,finish,active};
