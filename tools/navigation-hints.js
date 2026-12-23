'use strict';
const {hashDefinition} = require('./common');
const {caseRevision} = require('./business-verification');

// Compare only the reviewed navigation prefix. Keep selectors, URLs and data local.
function navigationHints(run, cases) {
  const hints = new Map(), groups = new Map();
  for (const [id,result] of Object.entries(run.results || {})) {
    const attempt = result.attempts?.at(-1), a = attempt?.actual, c = cases.get(id);
    const m = c?.metadata, checks = m?.page_ready?.checks;
    if (!a || !m?.target_system || !m.binding_scope?.pages?.length ||
        !Array.isArray(checks) || !checks.some(x=>x.kind==='route') ||
        !checks.some(x=>['visible','text'].includes(x.kind)) || !Array.isArray(c.actions)) continue;
    const pass = attempt.outcome === 'PASS';
    if (!pass && (!['FAIL','ERROR'].includes(attempt.outcome) ||
        !['navigation','page-ready'].includes(a.failure_phase) ||
        a.message === 'EXECUTOR_PROCESS_ENDED_WITHOUT_RESULT')) continue;
    const steps = c.actions.findIndex(x=>x.phase==='business');
    if (steps < 1 || a.case_revision !== caseRevision(c)) continue;
    const prefix = c.actions.slice(0,steps);
    const actor = c.actions[steps].actor || 'primary';
    if (prefix.some(x=>x.phase!=='navigation' || (x.actor || 'primary')!==actor)) continue;
    // A page-ready failure after the first business step may follow a submission.
    const count = pass ? steps : a.failed_step;
    if (!Number.isInteger(count) || count < 0 || count > steps ||
        (!pass && (a.failure_phase==='page-ready' ? count!==steps : count>=steps))) continue;
    if (!Array.isArray(a.action_results) || (!pass && a.action_results.length!==count) ||
        prefix.slice(0,count).some((action,i)=>{
          const r=a.action_results[i];
          return r?.index!==i || r.execution_status!=='passed' || r.action!==action.action ||
            r.action_revision!==hashDefinition(action);
        })) continue;
    const key = hashDefinition({actor,system:m.target_system,scope:m.binding_scope,ready:m.page_ready});
    if (!groups.has(key)) groups.set(key,{passes:new Map(),failures:new Map()});
    const {passes,failures} = groups.get(key), path = hashDefinition(prefix);
    if (pass) {
      if (!passes.has(path)) passes.set(path,{case_id:id,steps});
    } else {
      const point = path + ':' + count;
      if (!failures.has(point)) failures.set(point,{path,ids:[]});
      failures.get(point).ids.push(id);
    }
  }
  for (const {passes,failures} of groups.values()) {
    for (const {path,ids} of failures.values()) {
      const same = passes.get(path), alternative = same ? undefined : passes.values().next().value;
      for (const id of ids) {
        const related = ids.slice(0,6).filter(other=>other!==id).slice(0,5);
        const hint = '目标页尚未确认，先对照截图、路由和菜单激活状态。' +
          (same ? '同一路径也有通过记录，对比冷启动、登录初始化和菜单就绪时序，勿直接替换定位器' :
          alternative ? '先隔离验证同页通过用例的导航前缀，只调整导航并保留业务断言' :
          '核对后台实际入口和页面初始化，先验证目标路由及独立页面标识');
        hints.set(id,{hint,navigation:{same_path_pass:same?.case_id,alternative,
          related_failures:related,failed_count:ids.length}});
      }
    }
  }
  return hints;
}
module.exports={navigationHints};
