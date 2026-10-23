'use strict';

// Checklists prompt analysis; they never supply a business expected value.
const methods = {
  dashboard: {
    'metric-oracle': '核对指标公式、精度、空值和独立预期来源',
    'filter-boundaries': '核对筛选枚举、组合逻辑、日期边界及重置',
    'dimension-consistency': '核对汇总、明细、跨Tab及数据维度一致性',
    'presentation-export': '核对列表、排序、分页、导出及展示范围'
  },
  workflow: {
    'state-transitions': '核对合法及禁止的状态迁移和前后状态',
    'permission-gates': '核对角色、放行条件、拒绝路径和副作用',
    'retry-concurrency': '核对重试、幂等、并发和重复提交',
    'cross-page-effects': '核对跨页面结果、异步生效条件和恢复'
  },
  'batch-create': {
    'resource-chain': '核对上游资源准备顺序和关联约束',
    'parameter-combinations': '核对参数有效组合、边界、互斥与依赖',
    'step-propagation': '核对前后步骤联动、返回修改和清空传播',
    'creation-reconciliation': '核对实际创建数量、配置映射、部分失败和清理'
  }
};

function methodIssues(c) {
  const d = c.test_design, s = d.strategy, issues = [];
  if (!s || !['dashboard','workflow','batch-create','mixed'].includes(s.type)
    || typeof s.reason !== 'string' || !s.reason.trim() || !Array.isArray(s.components)
    || new Set(s.components).size !== s.components.length || s.components.some(k => !Object.hasOwn(methods,k))
    || (s.type === 'mixed' ? s.components.length < 2 : s.components.length !== 1 || s.components[0] !== s.type)) return ['DESIGN_METHOD_SELECTION_REQUIRED'];
  if (!Array.isArray(s.checks)) return ['DESIGN_METHOD_CHECKS_REQUIRED'];
  const expected = s.components.flatMap(type => Object.keys(methods[type]).map(id => `${type}/${id}`));
  if (s.checks.length !== expected.length || new Set(s.checks.map(x=>x?.id)).size !== expected.length
    || s.checks.some(x=>!x || !expected.includes(x.id))) return ['DESIGN_METHOD_CHECK_COVERAGE_REQUIRED'];
  for (const check of s.checks) {
    if (!['covered','not-applicable'].includes(check.status) || !check.reason?.trim()
      || !Array.isArray(check.step_ids) || new Set(check.step_ids).size !== check.step_ids.length
      || check.step_ids.some(id=>!d.steps.some(step=>step.step_id===id))
      || (check.status === 'covered' ? !check.step_ids.length : check.step_ids.length !== 0)) issues.push(`DESIGN_METHOD_CHECK_UNRESOLVED:${check.id}`);
  }
  return issues;
}
module.exports = { methods, methodIssues };
