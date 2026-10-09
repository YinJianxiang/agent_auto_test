'use strict';

const COVERAGE_DIMENSIONS = Object.freeze([
  { id: 'navigation', label: '导航与入口' },
  { id: 'structure', label: '页面结构与字段' },
  { id: 'filters', label: '筛选、排序与分页' },
  { id: 'data-consistency', label: 'UI/API/数据库一致性' },
  { id: 'export', label: '导出与文件内容' },
  { id: 'mutation', label: '新增、编辑与删除操作' },
  { id: 'permissions', label: '权限与角色' },
  { id: 'negative', label: '空数据、异常与边界' },
]);

const DIMENSION_HINTS = {
  navigation: /导航|入口|菜单|登录|跳转|路由|系统|页面入口/i,
  structure: /页面|字段|列|表格|展示|布局|按钮|控件/i,
  filters: /筛选|过滤|搜索|排序|分页|重置|查询|条件/i,
  'data-consistency': /接口|api|数据库|数据一致|数量|统计|计算|字段映射/i,
  export: /导出|下载|excel|xlsx|文件|报表/i,
  mutation: /新增|添加|编辑|修改|删除|保存|提交|启用|停用/i,
  permissions: /权限|角色|账号|可见|不可见|访问|授权|登录态/i,
  negative: /异常|失败|空数据|无数据|边界|非法|必填|重复|超时|错误/i,
};

const ATOMIC_TEMPLATES = {
  navigation: [
    ['entry', '从登录后入口定位目标系统/页面', 'page-identity'],
    ['route', '验证目标路由、标题和系统身份', 'navigation-identity'],
    ['handoff', '验证新旧系统跳转后的登录态和目标系统身份', 'system-handoff'],
  ],
  structure: [
    ['visible-controls', '验证页面核心控件、按钮和筛选项可见', 'visible-controls'],
    ['table-columns', '验证表格列、字段顺序和展示格式', 'table-columns'],
    ['row-rendering', '验证数据行渲染、空值和格式化规则', 'row-rendering'],
  ],
  filters: [
    ['single-filter', '验证每个筛选条件单独生效', 'filtered-result'],
    ['combined-filter', '验证多个筛选条件组合生效', 'filtered-result'],
    ['reset', '验证重置恢复默认查询状态', 'reset-state'],
    ['sort-pagination', '验证排序、分页和边界页行为', 'sort-pagination'],
  ],
  'data-consistency': [
    ['ui-api', '验证页面结果与接口响应字段/数量一致', 'ui-api-consistency'],
    ['api-db', '验证接口查询结果与只读数据库基线一致', 'api-db-consistency'],
    ['calculation', '验证金额、比例、ROI、数量等计算规则', 'calculation-oracle'],
  ],
  export: [
    ['download', '验证导出按钮触发下载且文件可打开', 'download'],
    ['schema', '验证导出文件表头、列顺序和行数', 'file-schema'],
    ['content', '验证导出文件内容与页面筛选结果一致', 'file-content'],
  ],
  mutation: [
    ['happy-path', '验证新增/编辑/删除成功后的页面和接口状态', 'mutation-result'],
    ['validation', '验证必填、格式、重复和边界校验', 'validation-message'],
    ['rollback', '验证失败操作不会产生部分提交或脏数据', 'state-unchanged'],
  ],
  permissions: [
    ['role-matrix', '验证不同角色的可见、可操作和不可操作范围', 'permission-matrix'],
    ['direct-access', '验证无权限用户直接访问路由/API被拒绝', 'permission-denied'],
  ],
  negative: [
    ['empty-state', '验证无数据时空状态、提示和导出行为', 'empty-state'],
    ['api-error', '验证接口异常、超时和错误提示', 'error-message'],
    ['boundary', '验证最大值、最小值、超长、特殊字符和重复提交', 'boundary-validation'],
  ],
};

function normalizeItems(value) {
  return Array.isArray(value) ? value.map((item) => String(item)).filter(Boolean) : [];
}

function allEvidence(input = {}) {
  return normalizeItems([
    ...(input.scope || []),
    ...(input.acceptanceCriteria || []),
    ...(input.operations || []),
    ...(input.filters || []),
    ...(input.expected || []),
  ]);
}

function buildCoverageMatrix(input = {}) {
  const items = allEvidence(input);
  const dimensions = COVERAGE_DIMENSIONS.map((dimension) => {
    const evidence = items.filter((item) => DIMENSION_HINTS[dimension.id]?.test(item));
    return {
      ...dimension,
      status: evidence.length ? 'planned' : 'uncovered',
      evidence,
      case_count: evidence.length,
    };
  });
  const planned = dimensions.filter((item) => item.status === 'planned').length;
  return {
    dimensions,
    summary: {
      total_dimensions: dimensions.length,
      planned_dimensions: planned,
      uncovered_dimensions: dimensions.length - planned,
      coverage_ratio: Number((planned / dimensions.length).toFixed(2)),
    },
  };
}

function assetHints(input = {}) {
  const assets = input.assets || input.asset_catalog || {};
  const flat = JSON.stringify(assets).toLowerCase();
  return {
    page: Boolean(assets.pages || assets.routes || flat.includes('route') || flat.includes('page')),
    controls: Boolean(assets.controls || assets.ui_contracts || assets.ui_labels || flat.includes('button')),
    table: Boolean(assets.tables || flat.includes('table') || flat.includes('column')),
    filters: Boolean(assets.filters || flat.includes('filter') || flat.includes('query')),
    api: Boolean(assets.api || assets.api_calls || assets.api_endpoints || flat.includes('endpoint')),
    db: Boolean(assets.database || assets.sql || assets.sql_statements || assets.table_references || flat.includes('mapper')),
    export: Boolean(assets.exports || flat.includes('export') || flat.includes('download') || flat.includes('xlsx')),
    permissions: Boolean(assets.permissions || flat.includes('permission') || flat.includes('role')),
  };
}

function pointStatus(dimensionId, input, evidence, hints) {
  const required = [];
  if (dimensionId === 'navigation' && !hints.page) required.push('page-registry-or-route');
  if (dimensionId === 'structure' && !hints.controls && !hints.table) required.push('page-controls-or-table-schema');
  if (dimensionId === 'filters' && !hints.filters) required.push('filter-definition');
  if (dimensionId === 'data-consistency' && !hints.api) required.push('api-contract');
  if (dimensionId === 'data-consistency' && input.require_database_oracle && !hints.db) required.push('read-only-database-oracle');
  if (dimensionId === 'export' && !hints.export) required.push('download-or-export-contract');
  if (dimensionId === 'mutation' && !input.allow_mutation) required.push('explicit-mutation-permission');
  if (dimensionId === 'permissions' && !hints.permissions) required.push('role-matrix');
  if (dimensionId === 'negative' && !hints.page && !hints.api) required.push('page-or-api-contract');
  return {
    status: evidence.length ? 'planned' : 'blocked',
    blocking: required.length ? required : (evidence.length ? [] : ['requirement-evidence']),
  };
}

function buildAtomicTestPlan(input = {}) {
  const items = allEvidence(input);
  const matrix = buildCoverageMatrix(input);
  const hints = assetHints(input);
  const points = [];
  for (const dimension of COVERAGE_DIMENSIONS) {
    const evidence = items.filter((item) => DIMENSION_HINTS[dimension.id]?.test(item));
    const status = pointStatus(dimension.id, input, evidence, hints);
    for (const [suffix, scenario, oracleType] of ATOMIC_TEMPLATES[dimension.id]) {
      const pointId = `${dimension.id}-${String(points.filter((item) => item.dimension === dimension.id).length + 1).padStart(3, '0')}`;
      points.push({
        test_point_id: pointId,
        dimension: dimension.id,
        scenario: suffix,
        title: scenario,
        oracle_type: oracleType,
        status: status.status,
        execution_status: status.status === 'planned' ? 'not-generated' : 'blocked',
        evidence: evidence.slice(0, 8),
        required_assets: status.blocking,
        generated_from: 'generic-atomic-coverage-templates',
      });
    }
  }
  const planned = points.filter((item) => item.status === 'planned').length;
  return {
    schema_version: 1,
    strategy: 'dimension-to-atomic-point',
    points,
    summary: {
      total_points: points.length,
      planned_points: planned,
      blocked_points: points.length - planned,
      executable_points: 0,
      dimension_summary: matrix.summary,
    },
  };
}

module.exports = { COVERAGE_DIMENSIONS, buildCoverageMatrix, buildAtomicTestPlan, DIMENSION_HINTS, ATOMIC_TEMPLATES };
