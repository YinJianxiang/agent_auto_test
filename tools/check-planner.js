'use strict';

// A candidate is evidence for the next design review, never permission to execute.
const { readDocument, sha256File } = require('./common');
const list = x => Array.isArray(x) ? x : [];
function validDate(s) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(s);
  return Number.isFinite(+d) && d.toISOString().slice(0,10) === s;
}

function matchSample(resource, context, now) {
  const query = resource.match;
  if (!query || !context.environment_ref || !context.account_profile) return {reason:'sample-not-specified'};
  const keys = Object.entries(query);
  if (!keys.length || keys.some(([k,v])=> !k || typeof v !== 'string' || !v.trim())) return {reason:'invalid-match'};
  const found = list(context.samples).filter(s => s && s.environment_ref === context.environment_ref &&
    s.account_profile === context.account_profile && s.id && validDate(s.date) &&
    (!context.date || s.date === context.date) && keys.every(([k,v])=>s.attributes?.[k]===v) &&
    Date.parse(s.checked_at)<=now && now<Date.parse(s.valid_until) && s.evidence?.sha256 &&
    (!resource.from_case || (s.from_case===resource.from_case && s.verified_state===true && s.object_id && query.object_id===s.object_id)));
  if (found.length!==1) return {reason:found.length?'ambiguous-sample':'no-current-sample'};
  const s=found[0];
  try {
    if (sha256File(s.evidence.file)!==s.evidence.sha256) return {reason:'stale-evidence'};
  } catch { return {reason:'missing-evidence'}; }
  return {sample_id:s.id,date:s.date,from_case:s.from_case};
}

function planCase(c,context={},now=Date.now()) {
  const q=c.metadata?.first_generation_review, checks=list(q?.checks), resources=list(q?.resources);
  const design=c.test_design, steps=list(design?.steps);
  const prerequisites=list(design?.prerequisites);
  const previous=new Map(), points=[];
  for (const check of checks) {
    if(!check || typeof check!=='object') continue;
    const blockers=[], candidates=[], dates=new Set(), required=new Set(list(check.requires));
    if (c.metadata?.design_status!=='reviewed') blockers.push('review-required');
    if (!check.id || previous.has(check.id) || !Array.isArray(check.requires) || !Array.isArray(check.depends_on) ||
        !list(check.step_indices).length) blockers.push('invalid-check');
    for (const i of list(check.step_indices)) {
      if (!Number.isInteger(i)||!steps[i]) blockers.push('missing-step:'+i);
      else if (!Array.isArray(steps[i].requires)) blockers.push('unknown-prerequisites:'+i);
      else for(const id of steps[i].requires) required.add(id);
    }
    for (const id of list(check.depends_on)) {
      const dep=previous.get(id);
      if (!dep || dep.blockers.length) blockers.push('dependency:'+id);
      else {
        candidates.push(...dep.candidates);
        if(dep.query_date) dates.add(dep.query_date);
      }
    }
    for (const id of required) {
      const resource=resources.find(r=>r?.id===id), pre=prerequisites.find(r=>r?.id===id);
      if (resource?.match || resource?.from_case) {
        const match=matchSample(resource,context,now);
        if (!match.sample_id) blockers.push(id+':'+match.reason);
        else { candidates.push({resource:id,...match}); dates.add(match.date); }
      } else if (!resource && !pre || resource && resource.status!=='ready' || pre && pre.status!=='ready') blockers.push('resource:'+id);
    }
    if (dates.size>1) blockers.push('conflicting-dates');
    const point={id:check.id,origin:check.origin,step_indices:check.step_indices,depends_on:check.depends_on,
      blockers,candidates,query_date:dates.size===1?[...dates][0]:undefined};
    points.push(point);
    previous.set(check.id,point);
  }
  const independent=points.filter(x=>!x.blockers.length).map(x=>x.id);
  const deferred=points.filter(x=>x.blockers.length).map(x=>x.id);
  const result={case_id:c.case_id,points,independent,deferred};
  if (independent.length && deferred.length && points.length===checks.length && new Set(checks.map(x=>x.id)).size===checks.length) {
    const active=checks.filter(x=>independent.includes(x.id));
    const indices=[...new Set(active.flatMap(x=>x.step_indices))].sort((a,b)=>a-b);
    // Preserve the original indices for review. Never copy executable actions into a draft.
    result.review_draft={
      original_step_indices:indices,
      steps:indices.map(i=>({step_id:steps[i].step_id,purpose:steps[i].purpose,expected:steps[i].expected})),
      checks:active.map(x=>({...x,step_indices:x.step_indices.map(i=>indices.indexOf(i))})),
      deferred_checks:[...list(q.deferred_checks),...checks.filter(x=>deferred.includes(x.id)).map(x=>({
        id:x.id,origin:x.origin,expected:x.expected,reason:previous.get(x.id).blockers.join(', ')
      }))],
      shared_step_indices:indices.filter(i=>checks.some(x=>deferred.includes(x.id)&&list(x.step_indices).includes(i)))
    };
  }
  return result;
}

function planSource(source,context={}) {
  const cases=source.cases.map(c=>planCase(c,context));
  return {cases,split_review:cases.filter(c=>c.independent.length && c.deferred.length).map(c=>c.case_id),
    instruction:'按原编号保留完整基线，独立检查点在新版本中重新审阅及绑定，保留未验项。样本日期用于查询并核对页面回显。候选状态不得直接用于写入。'};
}

function planWorkflow(file,inventory) {
  const ref=readDocument(file).artifacts?.cases;
  if (!ref || sha256File(ref.file)!==ref.sha256) throw Error('CURRENT_CASE_SOURCE_REQUIRED');
  return {source_revision:ref.sha256,...planSource(readDocument(ref.file),inventory?readDocument(inventory):{})};
}

function bindSampleDate(c, entry, inventory) {
  const token='{{sample_date}}';
  const fields=entry.actions.filter(a=>a.value===token);
  if (!entry.sample_check && !fields.length) return;
  if (!entry.sample_check || !inventory?.file || !inventory.sha256 || sha256File(inventory.file)!==inventory.sha256)
    throw Error('SAMPLE_INVENTORY_REVISION_REQUIRED');
  const context=readDocument(inventory.file);
  const point=planCase(c,context).points.find(p=>p.id===entry.sample_check);
  if(!point?.query_date || point.blockers.length) throw Error('UNRESOLVED_SAMPLE_DATE');
  if (!fields.length || !fields.some(a=>a.action==='expect-value') ||
      fields.some(a=>!['fill','expect-value'].includes(a.action))) throw Error('SAMPLE_DATE_ASSERTION_REQUIRED');
  for(const field of fields) field.value=point.query_date;
  return {check_id:point.id,date:point.query_date,samples:point.candidates,inventory,
    environment_ref:context.environment_ref,account_profile:context.account_profile};
}

function verifySampleDate(c,task) {
  const b=c.metadata?.sample_date_binding;
  if (!b) return;
  if (task.environment_ref!==b.environment_ref || task.actors?.primary?.account_profile!==b.account_profile)
    throw Error('SAMPLE_CONTEXT_MISMATCH');
  const current=bindSampleDate(c,{sample_check:b.check_id,actions:[{action:'expect-value',value:'{{sample_date}}'}]},b.inventory);
  if (current.date!==b.date || !list(c.actions).some(a=>a.action==='expect-value' && a.value===b.date))
    throw Error('SAMPLE_DATE_MISMATCH');
}

function bindingHints(run, source) {
  const cases=new Map(list(source?.cases).map(c=>[c.case_id,c]));
  const navigation=require('./navigation-hints').navigationHints(run,cases);
  return Object.entries(run.results||{}).flatMap(([case_id,r])=>{
    const attempt=list(r.attempts).at(-1), a=attempt?.actual;
    if (!a || !['FAIL','ERROR'].includes(attempt.outcome)) return [];
    const nav=navigation.get(case_id);
    if (nav) return [{case_id,step:a.failed_step+1,action:a.failure_phase==='page-ready'?'page-ready':a.failed_action,...nav}];
    const hint=a.message==='EXECUTOR_PROCESS_ENDED_WITHOUT_RESULT'?'检查执行器进程、最后步骤日志和实际提交状态，原因未明前暂停重试':
      a.failure_phase==='cleanup'?'核对恢复记录和当前状态':
      a.failure_phase==='navigation'||a.failure_phase==='page-ready'?'核对截图、当前路由、菜单激活状态和页面初始化，确认业务动作是否已执行':
      a.failed_action==='goto-system'||a.failed_action==='expect-url'?'核对当前配置域名、登录入口、页面初始化和完整路由':
      ['click','fill','expect-visible'].includes(a.failed_action)?'对照截图、激活页签、日期和对象。优先用可访问角色和名称，确认可见且唯一':
      '核对实际响应、断言与业务预期，勿按失败结果修改预期';
    const action=cases.get(case_id)?.actions?.[a.failed_step];
    const label=a.failed_action==='click' && /locator\.click: Timeout/i.test(a.message||'') && action?.action==='click' && typeof action.selector==='string' &&
      /^button(?::visible)?:text-is\("([^"\\]+)"\)$/.exec(action.selector)?.[1];
    const selector_candidate=label && !['navigation','page-ready','cleanup'].includes(a.failure_phase) ? {role:'button',name:label,exact:true} : undefined;
    return [{case_id,selector_candidate,step:Number.isInteger(a.failed_step)?a.failed_step+1:undefined,action:a.failed_action,hint}];
  });
}
module.exports={verifySampleDate,bindSampleDate,matchSample,planCase,planSource,planWorkflow,bindingHints};
