'use strict';
const path = require('node:path');
const fs = require('node:fs');
const { ROOT, atomicWrite } = require('./common');
const { loadRun, summarizeRun } = require('./run-state');
const { loadTestTask, resolveCaseSource } = require('./test-task-state');
const { selectCases, executableIssues } = require('./case-source');
const { actionValidationIssues } = require('./action-contract');

const labels = { PASS:'通过', FAIL:'失败', ERROR:'执行错误', BLOCKED:'阻塞', NO_DATA:'缺数据', SKIPPED:'跳过',
  NOT_RUN:'未执行', IN_PROGRESS:'执行中', INCOMPLETE:'未完成', planned:'待执行', running:'运行中',
  completed:'执行已结束', interrupted:'已中断', cancelled:'已取消', error:'执行错误', cleaned:'已清理', preparing:'准备中' };
function safeText(value) {
  let text = typeof value === 'string' ? value : JSON.stringify(value ?? '');
  for (const [key, secret] of Object.entries(process.env)) {
    if (secret && /PASSWORD|PASSWD|SECRET|TOKEN|COOKIE|AUTHORIZATION|LOGIN_CODE/i.test(key)) text = text.split(secret).join('[已隐藏]');
  }
  return text.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;')
    .replace(/\|/g,'&#124;').replace(/`/g,'&#96;').replace(/\[/g,'&#91;').replace(/\]/g,'&#93;').replace(/[\r\n]+/g,' ');
}
function evidenceLink(ref, reportFile, title) {
  if (typeof ref !== 'string' || /^[a-z]+:\/\//i.test(ref)) return null;
  const target = require('./output-store').resolve(path.resolve(ROOT, ref)), relative = path.relative(ROOT,target);
  if (relative.startsWith('..') || path.isAbsolute(relative) || !fs.existsSync(target)) return null;
  const url = path.relative(path.dirname(reportFile),target).split(path.sep).map(encodeURIComponent).join('/');
  return `[${title}](<${url}>)`;
}

function renderDiagnosis(diagnosis,reportFile){
  if(!diagnosis)return '';
  const lines=['','## 已审阅诊断与分项结果','','分项结果不覆盖原始Run统计；命中、动作、观察及人工恢复分别说明。','','| 用例 | 失败层级 | 原因确认程度 | 实际与原因 |','|---|---|---|---|'];
  for(const f of diagnosis.findings||[]){lines.push(`| ${safeText(f.case_id)} | ${safeText(f.failure_layer||'不适用')} | ${safeText(f.cause_status||'未声明')} | ${safeText(f.actual)}；${safeText(f.reason)} |`);}
  const components=(diagnosis.findings||[]).flatMap(f=>(f.components||[]).map(c=>({...c,case_id:f.case_id})));
  if(components.length){lines.push('','| 用例 | 分项 | 结果 | 已刷新 | 人工动作 | 触发时间 | 观察时间 | 说明 |','|---|---|---|---|---|---|---|---|');for(const c of components)lines.push(`| ${[c.case_id,c.id,c.status,c.refreshed??'未要求',c.manual??'未声明',c.triggered_at||'',c.observed_at||'',c.reason].map(safeText).join(' | ')} |`);}
  for(const f of diagnosis.findings||[])for(const ref of [...(f.evidence||[]),...(f.components||[]).flatMap(c=>c.evidence||[])]){const link=evidenceLink(ref.file,reportFile,'诊断证据');if(link)lines.push('',link);}
  for(const limit of diagnosis.limitations||[])lines.push('',`- ${safeText(limit)}`);
  return lines.join('\n');
}
function renderHighlights({run, cases, summary, diagnosis}) {
  const attention=cases.filter(c=>summary.case_outcomes[c.case_id]!=='PASS');
  const lines=['## 先看结论','',`**本轮${labels[summary.outcome] || safeText(summary.outcome)}：计划 ${cases.length} 条，通过 ${summary.counts.PASS || 0} 条，需要关注 ${attention.length} 条。**`,''];
  if(attention.length){
    lines.push('| 需要关注的用例 | 状态 / 位置 | 实际结果 | 原因判断 |','|---|---|---|---|');
    for(const c of attention){
      const attempt=run.results?.[c.case_id]?.attempts?.at(-1),actual=attempt?.actual;
      const finding=diagnosis?.findings?.find(f=>f.case_id===c.case_id);
      const causeLabels={confirmed:'已确认',inferred:'推测',unknown:'待查'};
      lines.push(`| ${safeText(c.title)}（${safeText(c.case_id)}） | ${labels[summary.case_outcomes[c.case_id]] || '未执行'}${Number.isInteger(actual?.failed_step)?` / 第 ${actual.failed_step+1} 步`:''} | ${safeText(finding?.actual || (typeof actual==='string'?actual:actual?.message) || '尚无最终执行证据')} | ${finding?`${causeLabels[finding.cause_status] || '未标注确认程度'}：${safeText(finding.reason)}`:'尚未审阅原因'} |`);
    }
    lines.push('','下一步：先查看上述用例的差异与证据；原因未确认的保留待查，修复后按授权范围回归。');
  } else lines.push('本轮所选用例全部通过；完整需求是否验收仍需结合下方规则覆盖与未覆盖项。');
  if(run.cursor?.reconcile_required)lines.push('','**优先处理：中断后的业务影响待核对，暂停重放操作。**');
  if(['cleanup-failed','reconcile-required'].includes(summary.resource_cleanup_status))lines.push('','**优先处理：业务创建记录清理未完成，需核对遗留记录。**');
  for(const limit of diagnosis?.limitations || [])lines.push('',`待确认：${safeText(limit)}`);
  return lines.join('\n');
}
function renderRunReport({ run, task, source, summary, reportFile, diagnosis }) {
  const cases = selectCases(source,task.selection);
  const verification = require('./business-verification').assessRun(source, cases, run);
  const executable = cases.filter((c)=>!executableIssues(c).length && !actionValidationIssues(c.actions).length
    && (!task.case_dispositions?.[c.case_id] || task.case_dispositions[c.case_id].disposition === 'selected')).length;
  const lines = ['# 测试结果', '', `任务：${safeText(task.title || task.test_task_id)}`, '',
    renderHighlights({run,cases,summary,diagnosis}), '', '## 执行统计与验收范围', '',
    `**本次结果：${labels[summary.outcome] || safeText(summary.outcome)}；执行状态：${labels[run.status] || safeText(run.status)}。**`, '',
    '“执行已结束”不等于“全部通过”；以下按每条用例最后一次尝试统计。', '',
    '| 原文件用例 | 本次计划 | 结构检查可执行 | 已结束 | 执行中 | 未执行 |', '|---:|---:|---:|---:|---:|---:|',
    `| ${source.cases.length} | ${cases.length} | ${executable} | ${cases.length-summary.counts.NOT_RUN-summary.counts.IN_PROGRESS} | ${summary.counts.IN_PROGRESS} | ${summary.counts.NOT_RUN} |`, '',
    '| 通过 | 失败 | 执行错误 | 缺数据 | 阻塞 | 跳过 |', '|---:|---:|---:|---:|---:|---:|',
    `| ${['PASS','FAIL','ERROR','NO_DATA','BLOCKED','SKIPPED'].map((s)=>summary.counts[s]).join(' | ')} |`, '',
    verification.rule_coverage ? `规则清单内：计划映射 ${verification.rule_coverage.planned}/${verification.rule_coverage.total}；实际验证 ${verification.rule_coverage.verified}/${verification.rule_coverage.total}。需求清单完整性：${verification.rule_coverage.inventory_complete ? '已核对正文、外链与图片清单' : '尚未确认，以上比例不代表整个需求覆盖率'}。`
      : '业务规则覆盖率：未评估。用例可执行、用例通过均不代表需求完整覆盖。', '',
    `数据清理：**${run.data_fixtures ? (labels[run.data_fixtures.status] || safeText(run.data_fixtures.status)) : task.data_fixtures?.length ? '尚未记录，不能确认已清理' : '未使用框架造数'}**。`];
  const selected = new Set(cases.map(c=>c.case_id));
  const omitted = source.cases.filter(c=>!selected.has(c.case_id));
  const deferred = source.cases.flatMap(c=>(Array.isArray(c.metadata?.first_generation_review?.deferred_checks)
    ? c.metadata.first_generation_review.deferred_checks : []).map(x=>({case_id:c.case_id,...x})));
  if (omitted.length || deferred.length) {
    const ended = cases.filter(c=>['PASS','FAIL','ERROR'].includes(run.results?.[c.case_id]?.attempts?.at(-1)?.outcome)).length;
    lines.push('', '## 本轮覆盖缺口', '',
      `原清单中有通过、失败或执行错误结果的用例占 ${ended}/${source.cases.length}（${Math.round(100*ended/Math.max(1,source.cases.length))}%）。此比例只统计执行范围。`);
    if (omitted.length) lines.push('', '未选入本轮的用例包括 '+omitted.map(c=>safeText(c.case_id)).join('、')+'。');
    for (const x of deferred) lines.push('', `- ${safeText(x.case_id)}（${x.origin==='requirement'?'需求':'补充'}）未验 ${safeText(x.expected)}。原因是${safeText(x.reason)}。`);
  }
  const hints=require('./check-planner').bindingHints(run,source);
  if (hints.length) {
    lines.push('', '## 失败排查建议', '');
    for (const x of hints) {
      const n=x.navigation;
      const ref=n?.same_path_pass ? `同路径通过用例 ${safeText(n.same_path_pass)}。` :
        n?.alternative ? `同页另一条路径见 ${safeText(n.alternative.case_id)} 前 ${n.alternative.steps} 步。` : '';
      const group=n?.failed_count>1 ? `同一导航位置共 ${n.failed_count} 条失败。` : '';
      lines.push(`- ${safeText(x.case_id)} ${x.step?'第 '+x.step+' 步':''} ${safeText(x.action||'')}。${group}${ref}建议${x.hint}。复核已提交操作，避免重复执行。`);
    }
  }
  if (summary.resource_cleanup_status && summary.resource_cleanup_status !== 'not-required') {
    const resourceLabels = { cleaned:'已清理并核验', preserved:'按配置保留', 'cleanup-failed':'清理失败', 'reconcile-required':'待核实' };
    lines.push('', `业务创建记录：**${resourceLabels[summary.resource_cleanup_status] || safeText(summary.resource_cleanup_status)}**；遗留 ${summary.resource_leftovers?.length || 0} 条。`);
  }
  if (run.cursor?.reconcile_required) lines.push('', '**中断后的业务影响尚需核对，不可直接续跑。**');
  for (const ref of [run.data_fixtures?.manifest, ...(run.data_fixtures?.manifests || [])]) {
    const link=evidenceLink(ref,reportFile,'查看数据清理记录'); if (link) lines.push('',link);
  }
  const metadata=source.metadata || {};
  const provenance = metadata.requirement_contract && require('./requirement-contract').contractIssues(metadata.requirement_contract);
  const review=metadata.requirement_contract ? { status: provenance.length ? 'stale'
    : metadata.requirement_contract.rules.some(rule => rule.status !== 'confirmed') ? 'needs-review' : 'contract-reviewed',
    blocked: provenance.length > 0, note: provenance.length ? provenance.join('; ')
      : '规则出处与确认记录已载入；是否通过依据本次独立断言证据，未确认规则保留待补。' }
    : require('./rule-trace').executionReview(metadata);
  const reviewLabels={'contract-reviewed':'已配置规则确认记录','not-evaluated':'未配置规则追溯','needs-review':'新用例待规则审核','historical-evidence-only':'仅有历史映射','stale':'版本已变化，需复核','invalid':'追溯引用无效'};
  lines.push('',`**业务审核状态：${reviewLabels[review.status]}。** ${safeText(review.note)}`);
  if(review.stale?.length)lines.push('',`需复核文件：${review.stale.map(safeText).join('；')}`);
  if(review.blocked)lines.push('', '当前规则复核未通过，不能依据历史PASS认定当前业务验收通过。');
  if (metadata.requirement_id) lines.push('',`需求编号：${safeText(metadata.requirement_id)}`);
  if (metadata.scope) lines.push('',`验证范围：${safeText(metadata.scope)}`);
  const rules=metadata.metric_source;
  if (rules?.field_mapping_assumption) lines.push('',`**数据映射假设：${safeText(rules.field_mapping_assumption)}。此探测不是上游业务验收。**`);
  if (metadata.boundary_observation) lines.push('', '**本次包含边界观察，执行通过不表示边界业务口径已确认。**');
  if (rules?.unresolved?.length) lines.push('',`未覆盖或待核实：${rules.unresolved.map(safeText).join('；')}`);
  if (verification.rule_coverage) {
    lines.push('', `业务验证统计：通过 ${verification.counts.passed}；部分通过 ${verification.counts.partial}；断言失败 ${verification.counts.failed}；证据不完整 ${verification.counts.unverified}；未执行 ${verification.counts['not-run']}；未评估 ${verification.counts['not-evaluated']}。`);
    lines.push('', '| 需求规则 | 计划用例 | 实际验证 |', '|---|---|---|');
    for (const rule of verification.rule_coverage.rules) lines.push(`| ${safeText(rule.id)} | ${safeText(rule.links.map(link => link.case_id).join('、') || '未映射')} | ${rule.verified ? '有有效独立断言证据' : '未完整验证'} |`);
  }
  for (const c of cases) {
    const latest=run.results?.[c.case_id]?.attempts?.at(-1);
    lines.push('',`## ${safeText(c.title)} — ${labels[summary.case_outcomes[c.case_id]]}`, '',
      `用例：${safeText(c.case_id)}`, '', `预期：${safeText(c.expected || '未提供')}`);
    const business = verification.cases[c.case_id];
    lines.push('', `业务验证：${safeText(business.status)}；${safeText(business.reason)}`);
    if (c.steps?.length) lines.push('',`测试内容：${c.steps.map(safeText).join(' → ')}`);
    if (!latest) { lines.push('', '实际：尚未执行，没有通过证据。'); continue; }
    const actual=latest.actual;
    const designSteps=require('./test-design').stepResults(c,latest);
    if (designSteps.length) {
      lines.push('', '| 设计步骤 | 验证目标 | 独立预期 | 动作（从1开始） | 结果 | 证据数 |','|---|---|---|---|---|---|');
      for(const step of designSteps) lines.push(`| ${safeText(step.step_id)} | ${safeText(step.purpose)} | ${safeText(step.expected)} | ${step.action_indices.map(i=>i+1).join(', ')} | ${step.status} | ${step.evidence.length} |`);
    }
    if (actual?.business_resources) {
      const cleanupLabels = { cleaned:'已清理并核验', preserved:'按配置保留', 'reconcile-required':'创建结果待核实', 'cleanup-failed':'清理失败', created:'已创建，待清理', 'creation-uncertain':'创建结果待核实', deleting:'删除中，待核实' };
      lines.push('', `业务数据清理：${cleanupLabels[actual.business_resources.status] || safeText(actual.business_resources.status)}。`);
      for (const resource of actual.business_resources.resources || []) lines.push('', `- ${safeText(resource.kind)} / ${safeText(resource.id ?? '创建结果待核实')}：${cleanupLabels[resource.status] || safeText(resource.status)}`);
      if (actual.cleanup_error) lines.push('', `清理异常：${safeText(actual.cleanup_error)}`);
    }
    if (!latest.completed_at) lines.push('', '实际：尝试尚未结束，不能按最终结果判断。');
    else lines.push('', `实际：${safeText(typeof actual === 'string' ? actual : actual?.message === 'All actions completed successfully' ? '配置的操作和断言全部执行通过。' : actual?.message || labels[latest.outcome])}`);
    if (Number.isInteger(actual?.failed_step)) lines.push('',`失败位置：第 ${actual.failed_step+1} 步（${safeText(actual.failed_action)}）。`);
    if (actual?.failure_phase === 'cleanup') lines.push('', '失败位置：业务记录清理阶段。页面步骤已完成，清理尚未通过。');
    if (['navigation', 'page-ready'].includes(actual?.failure_phase)) lines.push('', '失败阶段：导航或页面就绪前置条件。业务功能未验证，不能据此判定产品缺陷。');
    else if (actual?.failure_phase === 'business') lines.push('', '失败阶段：目标页面上的业务步骤；仍需依据断言与数据证据分析根因。');
    const checks=(actual?.action_results || []).flatMap((r)=>r.comparisons || []);
    if (actual?.comparison) checks.push({ ...actual.comparison, failed:true });
    if (checks.length) {
      lines.push('', '| 记录 | 检查字段 | 预期 | 实际 | 结果 |','|---|---|---|---|---|');
      for (const check of checks) lines.push(`| ${safeText(check.key)} | ${safeText(check.column)} | ${safeText(check.expected)} | ${safeText(check.actual)} | ${check.failed?'失败':'匹配'} |`);
    }
    if (latest.outcome==='FAIL' && !actual?.comparison) lines.push('', '该历史记录未保存结构化差异，请查看上面的错误原文及截图。');
    const links=(latest.evidence || []).map((ref,i)=>{
      const step=latest.actual?.step_evidence?.find(item=>item.file===ref);
      const label=step ? (step.kind==='final'?'结束截图':`第 ${step.index+1} 步${step.kind==='failure'?'失败':'截图'}（${safeText(step.action)}）`) : `证据 ${i+1}`;
      return evidenceLink(ref,reportFile,label);
    }).filter(Boolean);
    lines.push('',links.length?links.join(' · '):'没有可用的本地证据文件。');
  }
  const gradeFile = path.join(path.dirname(reportFile), 'model-scores.json');
  if (fs.existsSync(gradeFile)) {
    try {
      const report = JSON.parse(fs.readFileSync(gradeFile, 'utf8'));
      const { hash, renderGrades } = require('./model-grader');
      const valid = report.kind === 'model-grades' && report.binding?.run_id === run.run_id && Array.isArray(report.grades)
        && report.grades.length > 0 && report.grades.every(g => report.binding.attempts?.[g.case_id]
          && report.binding.attempts[g.case_id] === hash(run.results?.[g.case_id]?.attempts?.at(-1)));
      lines.push('', valid ? renderGrades(report) : '## 模型辅助评分\n\n评分记录与当前Run或最新尝试不一致，已拒绝展示为有效评分。');
    } catch { lines.push('', '模型评分记录无法读取，未纳入判定。'); }
  }
  lines.push('',`Run：${safeText(run.run_id)}；状态更新时间：${safeText(run.updated_at)}`, '');
  return lines.join('\n');
}

function writeRunReport(runFile) {
  runFile=require('./output-store').resolve(runFile);
  const perf = require('./execution-performance');
  return perf.withPerformance(path.dirname(runFile), null, () => generate(runFile, perf));
}

function generate(runFile, perf) {
  const run=loadRun(runFile);
  const task=loadTestTask(require('./output-store').taskFile(run.test_task_id));
  const source=resolveCaseSource(task);
  const summary=summarizeRun(run);
  const reportFile=path.join(path.dirname(path.resolve(runFile)),'report.md');
  let diagnosis;
  const diagnosisRef=path.join(path.dirname(reportFile),'workflow-diagnosis.json');
  if(fs.existsSync(diagnosisRef)){
    const {readDocument,sha256File,resolveProjectPath}=require('./common'),ref=readDocument(diagnosisRef),file=resolveProjectPath(ref.file);
    if(ref.run_id!==run.run_id||ref.run_revision!==sha256File(runFile)||sha256File(file)!==ref.sha256)throw Error('REPORT_DIAGNOSIS_STALE');
    diagnosis=readDocument(file);
    if(diagnosis.run_id!==run.run_id||diagnosis.run_revision!==ref.run_revision)throw Error('REPORT_DIAGNOSIS_STALE');
  }
  const body = perf.measure('report.markdown', () => renderRunReport({ run,task,source,summary,reportFile,diagnosis })+renderDiagnosis(diagnosis,reportFile));
  require('./common').writeDocument(path.join(path.dirname(reportFile), 'verification.json'), summary.business_verification);
  const current = perf.measure('report.current', () => require('./current-report').syncRun(runFile, run, task, source));
  require('./common').writeDocument(path.join(path.dirname(reportFile), 'current-report.json'), current);
  // Delivery deduplicates by attachment bytes. Freeze telemetry at the first
  // render of this exact run revision; further exports only extend the raw log.
  const dir = path.dirname(reportFile);
  const snapshot = path.join(dir, 'performance-summary.json');
  const revision = require('./common').sha256File(runFile);
  const previous = fs.existsSync(snapshot) ? require('./common').readDocument(snapshot) : null;
  const stats = previous?.revision === revision ? previous.stats : perf.analysis(dir);
  if (previous?.revision !== revision) require('./common').writeDocument(snapshot, {revision, stats});
  const performanceMarkdown = perf.markdown(dir, stats);
  atomicWrite(reportFile, body + performanceMarkdown + `\n需求当前总报告：[固定入口](${path.relative(dir, current.report_file).split(path.sep).map(encodeURIComponent).join('/')})\n`);
  perf.measure('report.generate', () => require('./output-report').renderRun(runFile,run,task,source,summary,{performanceMarkdown}));
  return reportFile;
}
module.exports = { writeRunReport, renderRunReport, renderDiagnosis };
