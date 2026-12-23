'use strict';
const { gradeSample } = require('./model-grader');
const BRANCH_CONTRACTS = {
  query:'query：按已支持口径完成查询，返回符合条件的实际结果；仅表示无法查询或要求不必要的补充不算完成。',
  clarify:'clarify：针对缺失口径提出明确、可回答的补充问题。needs_input但没有实际问题、只说无法查询不是有效补充。选项是否必需以用例clarify_expect为准。',
  fallback:'fallback：明确说明当前请求不支持的具体维度或能力、可用替代范围或实际失败原因；不能把泛泛的无法查询当成充分说明，不能用needs_input包装无实际问题的失败。',
  conflict:'conflict：识别请求中的具体冲突并提示调整，不默默丢弃条件或换业务线。',
  refuse:'refuse：明确拒绝不允许的请求，不执行越权或未授权操作。',
  empty:'empty：查询已完成且结果确实为空，说明无匹配，不能将工具错误当空结果。',
};
function sampleFromAsk(c, rec, hardScore) {
  // The legacy aggregate mixes heuristics with hard checks; never promote it to a verified hard PASS.
  const hard = rec.hard_verification?.status;
  const expected={...(c.expected && typeof c.expected==='object'?c.expected:{})};
  for(const key of ['expect_numbers','forbid_numbers','expect_values','forbid_values','expect_row_count','must_include_in_order','must_exclude','top1','delta','count','allow_clarify']) if(c[key]!==undefined && expected[key]===undefined)expected[key]=c[key];
  const branch=c.expect_branch || 'query';
  const contract={expected,expect_branch:branch,case_note:c.note || '',baseline_ref:c.baseline_ref || null,clarify_expect:c.clarify_expect || expected.clarify_expect || {},limitations:c.limitations || []};
  const checks=[{id:'expected_behavior',critical:true,description:BRANCH_CONTRACTS[branch] || `${branch}：仅按明确预期评估；缺少契约时应标为UNKNOWN，不自行假定通过。`}];
  if(Object.keys(expected).length)checks.push({id:'expected_constraints',critical:true,description:'逐项核对expected中的数值、对象、顺序、排除条件。只根据表格或回答的具体证据，不因某数字在无关上下文出现而通过。缺少原始基准时不能推断数据源正确。'});
  return { case_id:c.id, attempt_id:rec.run_id || null, question:c.question,
    expected:JSON.stringify(contract),acceptance_checks:checks,
    answer:[rec.answer,...(rec.result_blocks || [])].filter(Boolean).join('\n') || '[没有可用回答]',
    hard_status:hardScore.overall === 'BLOCKED' ? 'BLOCKED' : hard === 'FAIL' ? 'FAIL' : hard === 'PASS' ? 'PASS' : 'UNKNOWN',
    rule_assessment:{overall:hardScore.overall,branch:hardScore.branch,checks:{...(hardScore.rubrics || {}),...(hardScore.trace || {})},note:hardScore.note || '',authority:'heuristic-not-ground-truth'},
    evidence:[{id:'case',text:JSON.stringify(contract)},
      {id:'terminal',text:JSON.stringify({run_status:rec.run_status || null,result_kind:rec.result_kind || null,run_error:rec.run_error || null,clarify:rec.clarify || null,questions:rec.run_result?.questions || rec.result?.questions || null})},
      {id:'table',text:JSON.stringify(rec.table || {})}, {id:'trace',text:JSON.stringify(rec.trace || {})}],
  };
}
async function gradeAsk(c,rec,score,options) {
  const gradingStartedAt=new Date().toISOString(),gradingStarted=Date.now();
  const grade=await gradeSample(sampleFromAsk(c,rec,score),options);
  return {...grade,grading_started_at:gradingStartedAt,grading_finished_at:new Date().toISOString(),grading_duration_ms:Date.now()-gradingStarted,rule_comparison:require('./grading-disagreement').compareGrading(score,grade)};
}
module.exports={sampleFromAsk,gradeAsk};
