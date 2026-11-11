'use strict';
function compareGrading(rule, grade) {
  const ruleStatus=rule?.overall || 'UNKNOWN';
  const model=grade?.status==='GRADED'?grade.semantic_verdict:null;
  const failedChecks=Object.entries({...rule?.rubrics,...rule?.trace}).filter(([,v])=>v.status==='FAIL').map(([id,v])=>({id,reason:v.note || ''}));
  let status='REVIEW_REQUIRED';
  if(ruleStatus==='BLOCKED')status='NOT_COMPARABLE';
  else if(!model)status='UNGRADED';
  else if(['PASS','FAIL'].includes(ruleStatus)&&['PASS','FAIL'].includes(model))status=ruleStatus===model?'AGREEMENT':'DISAGREEMENT';
  return {status,rule_verdict:ruleStatus,model_verdict:model,failed_rule_checks:failedChecks,
    review_required:['DISAGREEMENT','REVIEW_REQUIRED','UNGRADED'].includes(status),
    adjudication:null,note:'规则为启发式检查，模型为独立语义检查；一致不证明正确，分歧不自动判定哪一方有错。'};
}
module.exports={compareGrading};
