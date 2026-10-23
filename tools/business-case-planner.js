'use strict';

const { hashDefinition } = require('./common');
const { passagesFor } = require('./deep-knowledge');

function buildBusinessCasePlan(source, context, classification, targetSystem) {
  const { auditCasePlan } = require('./case-plan-coverage');
  const authored = (source.cases || []).map((item, index) => ({
    ...item, case_id: item.case_id || `REQ-${index + 1}`,
    metadata: { ...(item.metadata || {}), target_system: item.metadata?.target_system || targetSystem,
      case_layer: item.metadata?.case_layer || (source.metadata?.business_flow_modules?.includes(item.module) ? 'flow' : 'module'),
      context_requirements: item.metadata?.context_requirements || source.metadata?.context_requirements,
      preflight_action_count: item.metadata?.preflight_action_count,
      system_classification: item.metadata?.system_classification || classification, require_system_classification: true,
      ...{ generated_type: 'business-rule-draft',
        requirement_id: item.metadata?.requirement_id || item.case_id || `REQ-${index + 1}`,
        review_status: item.metadata?.review_status || 'needs-binding',
        plan_status: item.metadata?.review_status === 'approved' ? 'planned' : 'blocked',
        execution_status: item.metadata?.review_status === 'approved' ? 'binding-validation-required' : 'blocked',
        required_assets: [...new Set([...(item.metadata?.required_assets || []),
          'action binding', 'business assertion binding'])],
        requirement_evidence: { field: `cases[${index}]`, title: item.title, expected: item.expected } },
      knowledge_evidence: passagesFor(context, `${item.title || ''}\n${item.expected || ''}`) },
  }));
  const criteria = source.acceptanceCriteria || [];
  if (!Array.isArray(criteria)) throw new Error('ACCEPTANCE_CRITERIA_MUST_BE_ARRAY');
  const generated = criteria.map((criterion, index) => {
    const rule = typeof criterion === 'string' ? { expected: criterion } : criterion;
    if (!rule || typeof rule.expected !== 'string' || !rule.expected.trim()) throw new Error(`ACCEPTANCE_EXPECTED_REQUIRED: ${index}`);
    const ruleId = rule.id || `AC-${index + 1}`;
    const title = rule.title || rule.expected;
    return { case_id: `BR-${ruleId}`, title, preconditions: rule.preconditions || [],
      steps: rule.steps || [], expected: rule.expected, actions: [],
      metadata: { generated_type: 'business-rule-draft', requirement_id: ruleId,
        context_requirements: rule.metadata?.context_requirements || source.metadata?.context_requirements,
        preflight_action_count: rule.metadata?.preflight_action_count,
        case_layer: rule.metadata?.case_layer || 'module',
        ...(rule.metadata?.flow_ref ? { flow_ref: rule.metadata.flow_ref } : {}),
        requirement_evidence: { field: `acceptanceCriteria[${index}]`, value: criterion },
        target_system: targetSystem, system_classification: classification, require_system_classification: true,
        plan_status: 'blocked', execution_status: 'blocked',
        review_status: 'needs-binding', required_assets: ['verified test data', 'action binding', 'business assertion binding'],
        knowledge_evidence: passagesFor(context, `${title}\n${rule.expected}`) } };
  });
  const cases = [...authored, ...generated].sort((left, right) => {
    const layer = item => item.metadata?.case_layer === 'flow' ? 1 : 0;
    return layer(left) - layer(right);
  });
  const ids = cases.map((c) => c.case_id);
  if (new Set(ids).size !== ids.length) throw new Error('DUPLICATE_BUSINESS_CASE_ID');
  const text = [source.title, ...(source.scope || []), ...cases.map((c) => `${c.title}\n${c.expected}`)].filter(Boolean).join('\n');
  const evidence = passagesFor(context, text);
  const reviewPoints = evidence.filter((e) => /风险|约束|验证|边界|不确定|流程/.test(e.heading)
    && !/验证记录|版本/.test(e.heading)
    && /风险|不能|不等于|必须|需|应|避免|是否|失败|重复|幂等|超时|补偿|中断|延迟|漏数|并发/.test(e.excerpt)).map((e) => ({
    id: `KR-${hashDefinition([e.file, e.line, e.excerpt]).slice(7, 19)}`,
    status: 'needs-review', evidence: e,
    question: '此知识约束是否适用于当前需求？核对当前源码和需求后补充业务预期、数据与断言。',
  }));
  const ruleCoverage = auditCasePlan(source, cases);
  return { cases, rule_coverage: ruleCoverage, summary: { requirement_authored: authored.length, requirement_drafts: generated.length,
    knowledge_review_points: reviewPoints.length, total: cases.length,
    context_declared: cases.filter(c => c.metadata?.context_requirements?.length).length,
    context_missing: cases.filter(c => !c.metadata?.context_requirements?.length).length,
    rule_coverage_status: ruleCoverage.status,
    status: cases.length ? 'requires-business-review-and-binding' : 'needs-acceptance-criteria',
    note: 'Knowledge passages are background evidence; they are not validated acceptance rules or executed coverage.' },
    review_points: reviewPoints };
}

module.exports = { buildBusinessCasePlan };
