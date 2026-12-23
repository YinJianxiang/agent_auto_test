'use strict';
const fs=require('node:fs');
const path=require('node:path');
const {loadCaseSource}=require('./case-source');
const {sha256File,resolveProjectPath,atomicWrite}=require('./common');

function text(value) {
  const raw=Array.isArray(value)?value.map(v=>typeof v==='string'?v:JSON.stringify(v)).join('\n')
    :typeof value==='object'&&value!==null?JSON.stringify(value):String(value??'');
  let result=raw;
  for(const [key,secret] of Object.entries(process.env)) if(secret&&/PASSWORD|PASSWD|SECRET|TOKEN|COOKIE|AUTHORIZATION|LOGIN_CODE/i.test(key)) result=result.split(secret).join('[已隐藏]');
  return result.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/\|/g,'&#124;').replace(/`/g,'&#96;').replace(/\[/g,'&#91;').replace(/\]/g,'&#93;').replace(/\r?\n/g,'<br>');
}
function buildRows(source){return source.cases.map(c=>{
 const m=c.metadata || {};
 const refs=(m.evidence_refs || []).map(r=>[r.file,r.line?`第${r.line}行`:'',r.quote].filter(Boolean).join('：'));
 if(m.requirement_evidence)refs.push(JSON.stringify(m.requirement_evidence));
 if(m.evidence)refs.push(typeof m.evidence==='string'?m.evidence:JSON.stringify(m.evidence));
 const gaps=[];
 if(!c.preconditions?.length)gaps.push('前置条件未填写（不代表无条件）');
 if(!c.steps?.length)gaps.push('操作步骤未填写');
 if(!c.expected)gaps.push('预期结果未填写');
 if(!refs.length)gaps.push('缺逐例规则出处');
 if(!c.actions?.length)gaps.push('未绑定执行动作');
 if(m.generated_type==='business-rule-draft' && !m.context_requirements?.length)gaps.push('未声明可核验的场景前提');
 if(m.requirement_contract) {
  for(const rule of m.requirement_contract.rules.filter(rule=>(m.rule_ids||[]).includes(rule.id))) {
   gaps.push(...rule.issues.map(issue=>`${rule.id}：${issue}`));
   gaps.push(...rule.uncertainties.map(issue=>`${rule.id}：${issue}`));
  }
  gaps.push(...require('./business-verification').verificationIssues(c));
 }
 if(m.context_requirements?.length && !Number.isInteger(m.preflight_action_count))gaps.push('场景前提尚未绑定执行前核验点');
 if(m.required_assets)gaps.push(...m.required_assets);
 if(m.limitation)gaps.push(m.limitation);
 if(m.navigation_evidence && m.navigation_evidence.status!=='located')gaps.push('页面定位：'+m.navigation_evidence.status);
 if(m.flow_binding)gaps.push('复用流程：'+m.flow_binding.status+(m.flow_binding.reason?'；'+m.flow_binding.reason:''));
 return {id:c.case_id,title:c.title,module:c.module || m.module || '未分类',priority:c.priority || m.priority || '未指定',
  preconditions:c.preconditions || [],steps:c.steps || [],expected:c.expected,
  source:refs.length?refs:['未提供逐例出处'],navigation:m.navigation_evidence,gaps:[...new Set(gaps)],action_count:c.actions?.length || 0};
});}
function renderTable(source,ref,revision){
 const rows=buildRows(source);
 const coverage=source.metadata?.requirement_rule_coverage;
 const review=source.metadata?.generation_review_audit;
 const summary=source.metadata?.generation_review?.summary;
 const reviewLines=review?[
   `生成复核：${text(review.status)}。${text(review.note)}`, '',
   ...(review.issues || []).map(issue=>`- ${text(issue.code)}${issue.id?'：'+text(issue.id):''}`), '']:[];
 const selection=source.metadata?.generation_review?.test_selection;
 const first=source.metadata?.first_generation_quality;
 if(first) reviewLines.push(`首次生成质量：${text(first.status)}。${text(first.note)}`, '',
   ...(first.cases || []).flatMap(c=>(c.issues || []).map(code=>`- ${text(c.case_id)}：${text(code)}`)), '');
 const asList=value=>Array.isArray(value)?value:[];
 if(review?.test_selection) reviewLines.push(`等价类与样本选择：${text(review.test_selection.status)}；声明分组 ${review.test_selection.partition_count||0}；类/边界目标 ${review.test_selection.target_count||0}；关联用例 ${review.test_selection.assigned_case_count||0}。这些统计不是已验证样本数。`,'');
 if(selection) reviewLines.push(
   '| 分组 | 类 / 边界 | 代表值 / 边界值 | 独立预期 | 状态 | 用例 |',
   '|---|---|---|---|---|---|',
   ...asList(selection.partitions).filter(Boolean).flatMap(p=>[...asList(p.classes),...asList(p.boundaries)].filter(Boolean)
     .map(e=>`| ${text(p.id)} | ${text(e.id)} | ${text(Object.hasOwn(e,'representative')?e.representative:e.values)} | ${text(e.expected)} | ${text(e.status)} | ${text(e.case_ids)} |`)),
   '', '| 用例 | 验证分支 | 类 / 边界 | 必要组合 | 新增验证价值 |', '|---|---|---|---|---|',
   ...asList(selection.case_assignments).filter(Boolean).map(a=>`| ${text(a.case_id)} | ${text(a.branch)} | ${text(a.target_ids)} | ${text(a.interaction_ids)} | ${text(a.additional_value)} |`), '');
 const coverageLines=coverage?.total!==undefined
   ? [`规则清单：${coverage.total}条；模块已规划 ${coverage.counts?.['module-planned']||0}；主流程已规划 ${coverage.counts?.['flow-planned']||0}；待补依据 ${coverage.counts?.blocked||0}；未覆盖 ${coverage.counts?.uncovered||0}；引用错误 ${coverage.counts?.['invalid-reference']||0}。清单范围：${text(source.metadata?.rule_inventory_scope||'未说明')}；完整性：${source.metadata?.rule_inventory_complete?'已声明完整':'未声明完整'}。`,
     ...coverage.rules.filter(r=>['uncovered','invalid-reference'].includes(r.status)).map(r=>`- ${text(r.id)}：${text(r.expected)}（${text(r.status)}）`)]
   : [];
 const matrix=require('./scenario-matrix').auditScenarioMatrix(source.metadata?.scenario_matrix,source.cases);
 const matrixLines=matrix.status==='not-evaluated'?[]:[
   `场景矩阵：${text(matrix.status)}。仅表示设计关联，不代表执行通过。`, '',
   '| 组合 | 维度值 | 适用决定 / 原因 | 层级 | 关联用例 | 规划状态 |',
   '|---|---|---|---|---|---|',
   ...matrix.rows.flatMap(row=>row.coverage.map(cell=>`| ${text(row.id)} | ${text(row.values)} | ${text(row.status+' / '+row.reason)} | ${text(cell.layer)} | ${text(cell.case_ids)} | ${text(cell.status)} |`)),
   ...matrix.omitted_combinations.map(values=>`- 未登记组合：${text(values)}`),
   ...matrix.invalid_case_ids.map(id=>`- 无效矩阵关联：${text(id)}`), ''];
 return ['# 用例展示表','',`输入：${text(ref)}`,`版本：${text(revision)}`,`共 ${rows.length} 条。此表展示用例内容，不是执行报告；有步骤或动作不代表业务验证通过。`,
 ...(typeof summary==='string' && summary.trim()?['',`**Review 摘要**：${text(summary.trim())}（本版共 ${rows.length} 条）`]:[]),
 '',`范围：${text(source.metadata?.scope || source.scope || source.metadata?.execution_scope || '未声明')}`,
 `需求入口：${text(source.metadata?.source || source.metadata?.requirement_id || '未声明')}`,
 `已知限制：${text(source.metadata?.limitations || source.metadata?.known_gaps || '未声明')}`,'',...coverageLines,'',...matrixLines,
 ...reviewLines,
 '| 编号 | 模块 / 优先级 | 测什么 | 前置条件 | 怎么测 | 应得到什么 | 规则出处 | 待补信息 / 动作数 |',
 '|---|---|---|---|---|---|---|---|',
 ...rows.map(r=>`| ${text(r.id)} | ${text(r.module+' / '+r.priority)} | ${text(r.title)} | ${text(r.preconditions.length?r.preconditions:'未填写')} | ${text(r.steps.length?r.steps:'未填写；未自动补造')} | ${text(r.expected || '未填写')} | ${text(r.source)} | ${text(r.gaps.length?r.gaps:'未发现上述字段缺项；不代表业务覆盖完整')}<br>已绑定 ${r.action_count} 个动作 |`),
 '', '页面定位参考（与业务预期分开，不自动补写步骤）：',
 ...rows.filter(r=>r.navigation).map(r=>`- ${text(r.id)}：${text(r.navigation.status)}；${text(r.navigation.route || '暂无可用路径')}`),''].join('\n');
}
function writeCaseTable(ref,output){
 const input=resolveProjectPath(ref),target=resolveProjectPath(output);
 if(input.toLowerCase()===target.toLowerCase())throw new Error('OUTPUT_MUST_DIFFER_FROM_CASE_SOURCE');
 if(path.extname(target).toLowerCase()!=='.md')throw new Error('OUTPUT_MUST_BE_MARKDOWN');
 const source=loadCaseSource(input),revision='sha256:'+sha256File(input);
 fs.mkdirSync(path.dirname(target),{recursive:true});
 atomicWrite(target,renderTable(source,ref,revision));
 return {output:target,case_count:source.cases.length,source_revision:revision};
}
module.exports={buildRows,renderTable,writeCaseTable};
