'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { buildAtomicTestPlan } = require('../core/coverage-planner');

test('atomic coverage expands each generic dimension into reusable test points', () => {
  const plan = buildAtomicTestPlan({
    scope: ['进入页面', '按日期筛选并重置', '导出 Excel', '接口数据与数据库一致'],
    assets: { routes: ['/demo'], filters: ['date'], api_endpoints: ['/demo/list'], sql_statements: ['select'] },
    require_database_oracle: true,
  });
  assert.equal(plan.summary.total_points, 24);
  assert.ok(plan.points.some((item) => item.test_point_id === 'filters-003' && item.status === 'planned'));
  assert.ok(plan.points.some((item) => item.dimension === 'permissions' && item.status === 'blocked'));
  assert.ok(plan.points.every((item) => item.oracle_type));
});

test('atomic coverage blocks execution rather than inventing selectors or permissions', () => {
  const plan = buildAtomicTestPlan({ scope: ['打开页面'] });
  const exportPoint = plan.points.find((item) => item.test_point_id === 'export-001');
  const permissionPoint = plan.points.find((item) => item.test_point_id === 'permissions-001');
  assert.equal(exportPoint.status, 'blocked');
  assert.ok(exportPoint.required_assets.length > 0);
  assert.equal(permissionPoint.execution_status, 'blocked');
});

