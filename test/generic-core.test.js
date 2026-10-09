'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { buildCoverageMatrix } = require('../core/coverage-planner');
const { classifyRequirementSystem, buildNavigationPlan } = require('../tools/system-routing');

test('routing engine works with a custom catalog without business-specific code', () => {
  const catalog = {
    systems: {
      alpha: {
        label: 'Alpha',
        classifier: {
          explicit: ['alpha platform'],
          routes: ['/alpha/'],
          features: [{ id: 'reports', label: 'Reports', patterns: ['report'], weight: 30 }],
        },
      },
      beta: {
        label: 'Beta',
        classifier: {
          explicit: ['beta platform'],
          routes: ['/beta/'],
          features: [{ id: 'admin', label: 'Administration', patterns: ['admin'], weight: 30 }],
        },
      },
    },
    navigation: {
      default_entry_system: 'alpha',
      plans: {
        alpha: { entry_system: 'alpha', target_system: 'alpha', handoff_required: false },
        beta: { entry_system: 'alpha', target_system: 'beta', handoff_required: true },
      },
    },
  };
  const result = classifyRequirementSystem({ content: 'Open the beta platform /beta/reports' }, { catalog });
  assert.equal(result.target_system, 'beta');
  assert.equal(result.navigation_plan.entry_system, 'alpha');
  assert.equal(result.navigation_plan.handoff_required, true);
  assert.equal(buildNavigationPlan('alpha', { catalog }).target_system, 'alpha');
});

test('coverage planner reports planned and uncovered generic dimensions', () => {
  const matrix = buildCoverageMatrix({
    scope: ['打开菜单入口', '按日期筛选并重置', '导出 Excel 文件'],
  });
  assert.equal(matrix.summary.total_dimensions, 8);
  assert.equal(matrix.dimensions.find((item) => item.id === 'navigation').status, 'planned');
  assert.equal(matrix.dimensions.find((item) => item.id === 'filters').status, 'planned');
  assert.equal(matrix.dimensions.find((item) => item.id === 'permissions').status, 'uncovered');
});
