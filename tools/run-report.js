'use strict';
const path = require('node:path');
const fs = require('node:fs');
const { ROOT, TASKS_ROOT, atomicWrite } = require('./common');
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
  const target = path.resolve(ROOT, ref), relative = path.relative(ROOT,target);
  if (relative.startsWith('..') || path.isAbsolute(relative) || !fs.existsSync(target)) return null;
  const url = path.relative(path.dirname(reportFile),target).split(path.sep).map(encodeURIComponent).join('/');
  return `[${title}](<${url}>)`;
}

function renderRunReport({ run, task, source, summary, reportFile }) {
  const cases = selectCases(source,task.selection);
  const executable = cases.filter((c)=>!executableIssues(c).length && !actionValidationIssues(c.actions).length
    && (!task.case_dispositions?.[c.case_id] || task.case_dispositions[c.case_id].disposition === 'selected')).length;
  const lines = ['# 测试结果', '', `任务：${safeText(task.title || task.test_task_id)}`, '',
    `**本次结果：${labels[summary.outcome] || safeText(summary.outcome)}；执行状态：${labels[run.status] || safeText(run.status)}。**`, '',
    '“执行已结束”不等于“全部通过”；以下按每条用例最后一次尝试统计。', '',
    '| 原文件用例 | 本次计划 | 结构检查可执行 | 已结束 | 执行中 | 未执行 |', '|---:|---:|---:|---:|---:|---:|',
    `| ${source.cases.length} | ${cases.length} | ${executable} | ${cases.length-summary.counts.NOT_RUN-summary.counts.IN_PROGRESS} | ${summary.counts.IN_PROGRESS} | ${summary.counts.NOT_RUN} |`, '',
    '| 通过 | 失败 | 执行错误 | 缺数据 | 阻塞 | 跳过 |', '|---:|---:|---:|---:|---:|---:|',
    `| ${['PASS','FAIL','ERROR','NO_DATA','BLOCKED','SKIPPED'].map((s)=>summary.counts[s]).join(' | ')} |`, '',
    '业务规则覆盖率：未评估。用例可执行、用例通过均不代表需求完整覆盖。', '',
    `数据清理：**${run.data_fixtures ? (labels[run.data_fixtures.status] || safeText(run.data_fixtures.status)) : task.data_fixtures?.length ? '尚未记录，不能确认已清理' : '未使用框架造数'}**。`];
  if (run.cursor?.reconcile_required) lines.push('', '**中断后的业务影响尚需核对，不可直接续跑。**');
  for (const ref of [run.data_fixtures?.manifest, ...(run.data_fixtures?.manifests || [])]) {
    const link=evidenceLink(ref,reportFile,'查看数据清理记录'); if (link) lines.push('',link);
  }
  const metadata=source.metadata || {};
  if (metadata.requirement_id) lines.push('',`需求编号：${safeText(metadata.requirement_id)}`);
  if (metadata.scope) lines.push('',`验证范围：${safeText(metadata.scope)}`);
  const rules=metadata.metric_source;
  if (rules?.field_mapping_assumption) lines.push('',`**数据映射假设：${safeText(rules.field_mapping_assumption)}。此探测不是上游业务验收。**`);
  if (metadata.boundary_observation) lines.push('', '**本次包含边界观察，执行通过不表示边界业务口径已确认。**');
  if (rules?.unresolved?.length) lines.push('',`未覆盖或待核实：${rules.unresolved.map(safeText).join('；')}`);
  for (const c of cases) {
    const latest=run.results?.[c.case_id]?.attempts?.at(-1);
    lines.push('',`## ${safeText(c.title)} — ${labels[summary.case_outcomes[c.case_id]]}`, '',
      `用例：${safeText(c.case_id)}`, '', `预期：${safeText(c.expected || '未提供')}`);
    if (c.steps?.length) lines.push('',`测试内容：${c.steps.map(safeText).join(' → ')}`);
    if (!latest) { lines.push('', '实际：尚未执行，没有通过证据。'); continue; }
    const actual=latest.actual;
    if (!latest.completed_at) lines.push('', '实际：尝试尚未结束，不能按最终结果判断。');
    else lines.push('', `实际：${safeText(typeof actual === 'string' ? actual : actual?.message === 'All actions completed successfully' ? '配置的操作和断言全部执行通过。' : actual?.message || labels[latest.outcome])}`);
    if (Number.isInteger(actual?.failed_step)) lines.push('',`失败位置：第 ${actual.failed_step+1} 步（${safeText(actual.failed_action)}）。`);
    const checks=(actual?.action_results || []).flatMap((r)=>r.comparisons || []);
    if (actual?.comparison) checks.push({ ...actual.comparison, failed:true });
    if (checks.length) {
      lines.push('', '| 记录 | 检查字段 | 预期 | 实际 | 结果 |','|---|---|---|---|---|');
      for (const check of checks) lines.push(`| ${safeText(check.key)} | ${safeText(check.column)} | ${safeText(check.expected)} | ${safeText(check.actual)} | ${check.failed?'失败':'匹配'} |`);
    }
    if (latest.outcome==='FAIL' && !actual?.comparison) lines.push('', '该历史记录未保存结构化差异，请查看上面的错误原文及截图。');
    const links=(latest.evidence || []).map((ref,i)=>evidenceLink(ref,reportFile,`证据 ${i+1}`)).filter(Boolean);
    lines.push('',links.length?links.join(' · '):'没有可用的本地证据文件。');
  }
  lines.push('',`Run：${safeText(run.run_id)}；状态更新时间：${safeText(run.updated_at)}`, '');
  return lines.join('\n');
}

function writeRunReport(runFile) {
  const run=loadRun(runFile);
  const task=loadTestTask(path.join(TASKS_ROOT,run.test_task_id,'task.yaml'));
  const source=resolveCaseSource(task);
  const summary=summarizeRun(run);
  const reportFile=path.join(path.dirname(path.resolve(runFile)),'report.md');
  atomicWrite(reportFile,renderRunReport({ run,task,source,summary,reportFile }));
  return reportFile;
}
module.exports = { writeRunReport, renderRunReport };
