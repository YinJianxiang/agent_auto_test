'use strict';

function slug(value) {
  return String(value || 'item').toLowerCase().replace(/[^a-z0-9\u4e00-\u9fff]+/g, '-').replace(/^-|-$/g, '').slice(0, 48) || 'item';
}

function caseRecord(id, title, expected, options = {}) {
  const required = options.requiredAssets || [];
  const actions = options.actions || [];
  const blocked = options.blocked === true;
  return {
    case_id: id,
    title,
    steps: options.steps || [title],
    expected,
    actions,
    boundaries: options.boundaries || [],
    metadata: {
      generated_type: 'knowledge-driven-test-point',
      dimension: options.dimension || 'structure',
      scenario: options.scenario || 'default',
      oracle_type: options.oracleType || 'requirement-or-browser-evidence',
      plan_status: blocked ? 'blocked' : 'planned',
      execution_status: blocked ? 'blocked' : (actions.length ? 'executable' : 'not-generated'),
      required_assets: required,
      evidence: options.evidence || [],
      target_system: options.targetSystem,
      require_system_classification: true,
    },
  };
}

function pageActions(observation, targetSystem) {
  const actions = [{ action: 'goto-system', system: targetSystem }];
  if (observation?.route) actions.push({ action: 'expect-url', includes: observation.route.replace(/^#/, '') });
  return actions;
}

function visibleTextActions(observation, targetSystem, texts) {
  return [...pageActions(observation, targetSystem), ...texts.filter(Boolean).map((text, index) => ({ action: 'expect-text', selector: 'body', text, ...(index === texts.length - 1 ? { screenshot: true } : {}) }))];
}

function sourceCases(source, targetSystem) {
  return (source.cases || []).map((item, index) => ({
    ...item,
    case_id: item.case_id || `requirement-${String(index + 1).padStart(3, '0')}`,
    metadata: {
      ...(item.metadata || {}),
      generated_type: item.metadata?.generated_type || 'requirement-authored-case',
      dimension: item.metadata?.dimension || 'business-rule',
      target_system: item.metadata?.target_system || targetSystem,
      require_system_classification: true,
    },
  }));
}

function buildKnowledgeDrivenCases(source, knowledge, classification, targetSystem) {
  const observation = knowledge?.facts?.browser_observations?.find((item) => item.system === targetSystem) || null;
  const controls = observation?.controls || [];
  const tables = observation?.tables || [];
  const cases = [];
  let seq = 0;
  const add = (prefix, title, expected, options = {}) => {
    seq += 1;
    cases.push(caseRecord(`KD-${prefix}-${String(seq).padStart(3, '0')}`, title, expected, { ...options, targetSystem }));
  };

  add('NAV', '从旧系统登录入口跳转到目标系统', `成功进入${targetSystem}，登录态保持有效`, {
    dimension: 'navigation', scenario: 'system-handoff', oracleType: 'system-identity',
    actions: pageActions(observation, targetSystem), evidence: [observation?.navigation, observation?.url].filter(Boolean),
  });
  add('NAV', '验证目标页面路由和系统标题', `URL 包含 ${observation?.route || '目标路由'}，页面身份与业务知识一致`, {
    dimension: 'navigation', scenario: 'route-identity', oracleType: 'navigation-identity',
    actions: visibleTextActions(observation, targetSystem, [observation?.title]), evidence: [observation?.route, observation?.title].filter(Boolean),
  });
  add('NAV', '刷新目标页面后验证登录态和页面恢复', '刷新后不返回登录页，目标页面和核心内容仍可见', {
    dimension: 'navigation', scenario: 'refresh-session', requiredAssets: ['authenticated browser state', 'refresh action binding'],
    evidence: [observation?.route].filter(Boolean),
  });

  controls.forEach((control) => {
    add('CTL', `验证控件“${control.label}”可见`, `页面显示${control.type}控件“${control.label}”`, {
      dimension: 'structure', scenario: 'control-visible', oracleType: 'visible-control',
      actions: visibleTextActions(observation, targetSystem, [control.label]), evidence: [control],
    });
    if (Array.isArray(control.options) && control.options.length) {
      add('CTL', `验证“${control.label}”选项完整`, `选项包含：${control.options.join('、')}`, {
        dimension: 'structure', scenario: 'control-options', oracleType: 'control-options',
        actions: visibleTextActions(observation, targetSystem, control.options), evidence: [control],
      });
    }
  });

  tables.forEach((table) => {
    add('TAB', `验证“${table.label}”表格及字段`, `显示“${table.label}”表格，字段顺序包含：${table.columns.join('、')}`, {
      dimension: 'structure', scenario: 'table-columns', oracleType: 'table-columns',
      actions: visibleTextActions(observation, targetSystem, [table.label, ...table.columns]), evidence: [table],
    });
    add('TAB', `验证“${table.label}”数据行格式`, '日期、ID、名称、数量、金额和 ROI 按字段类型正确展示，空值不显示为 undefined/NaN', {
      dimension: 'structure', scenario: 'row-format', oracleType: 'row-rendering',
      requiredAssets: [`${table.id} stable selector`, 'normal test data'], evidence: [table],
    });
    add('TAB', `验证“${table.label}”空数据状态`, '无匹配数据时显示空状态，且不保留上一次查询数据', {
      dimension: 'negative', scenario: 'empty-table', oracleType: 'empty-state',
      requiredAssets: [`${table.id} stable selector`, 'empty-result test data'], evidence: [table],
    });
  });

  const filterControls = controls.filter((control) => !['button'].includes(control.type) && control.label !== '维度');
  filterControls.forEach((control) => {
    add('FLT', `验证“${control.label}”单条件筛选`, `查询结果均满足“${control.label}”所选条件，三个业务表格联动更新`, {
      dimension: 'filters', scenario: 'single-filter', oracleType: 'filtered-result',
      requiredAssets: [`${control.label} stable selector`, `${control.label} test fixture`, 'query button selector'], evidence: [control],
    });
    if (control.type === 'range-input') {
      add('BND', `验证“${control.label}”等于下限边界`, '等于下限的数据被正确包含，低于下限的数据被排除', {
        dimension: 'negative', scenario: 'inclusive-lower-boundary', oracleType: 'boundary-result',
        requiredAssets: [`${control.label} selector`, 'boundary test fixture'], boundaries: ['equal lower bound', 'below lower bound'], evidence: [control],
      });
      add('BND', `验证“${control.label}”等于上限边界`, '等于上限的数据被正确包含，高于上限的数据被排除', {
        dimension: 'negative', scenario: 'inclusive-upper-boundary', oracleType: 'boundary-result',
        requiredAssets: [`${control.label} selector`, 'boundary test fixture'], boundaries: ['equal upper bound', 'above upper bound'], evidence: [control],
      });
      add('BND', `验证“${control.label}”下限大于上限`, '系统阻止查询或给出明确校验提示，不提交无效范围', {
        dimension: 'negative', scenario: 'reversed-range', oracleType: 'validation-message',
        requiredAssets: [`${control.label} selector`, 'validation message oracle'], boundaries: ['lower > upper'], evidence: [control],
      });
    }
  });

  add('FLT', '验证多个筛选条件组合查询', '日期、投放组、剧名/剧 ID、短剧类型及数值范围同时生效，返回条件交集', {
    dimension: 'filters', scenario: 'combined-filter', oracleType: 'filtered-result',
    requiredAssets: ['combined filter fixture', 'stable filter selectors', 'query button selector'], evidence: filterControls,
  });
  add('FLT', '验证重置恢复默认查询条件', '点击重置后筛选项恢复默认值，历史查询条件和结果状态被清理', {
    dimension: 'filters', scenario: 'reset', oracleType: 'default-filter-state',
    requiredAssets: ['reset button selector', 'filter default values'], evidence: controls.filter((item) => item.label === '重置'),
  });
  add('FLT', '验证按组/按人维度切换', '按组和按人切换后数据粒度、表格结果及相关字段符合需求口径', {
    dimension: 'filters', scenario: 'dimension-switch', oracleType: 'grouping-rule',
    requiredAssets: ['dimension selector', 'group/person fixture', 'grouping business oracle'], evidence: controls.filter((item) => item.label === '维度'),
  });
  add('FLT', '验证开始日期等于结束日期', '允许查询单日数据，结果日期全部等于所选日期', {
    dimension: 'negative', scenario: 'single-day-range', oracleType: 'date-boundary',
    requiredAssets: ['date selectors', 'single-day fixture'], boundaries: ['start date = end date'],
  });
  add('FLT', '验证开始日期晚于结束日期', '系统阻止查询并显示日期范围校验提示', {
    dimension: 'negative', scenario: 'reversed-date-range', oracleType: 'validation-message',
    requiredAssets: ['date selectors', 'date validation oracle'], boundaries: ['start date > end date'],
  });

  tables.forEach((table) => {
    add('DATA', `验证“${table.label}”页面与查询接口一致`, '页面行数、主键及核心指标与接口响应一致', {
      dimension: 'data-consistency', scenario: 'ui-api', oracleType: 'api-response',
      requiredAssets: [`${table.id} API contract`, `${table.id} selector`, 'normal fixture'], evidence: [table],
    });
    add('DATA', `验证“${table.label}”接口与测试数据库一致`, '接口主键、日期及核心指标与测试数据库查询结果一致', {
      dimension: 'data-consistency', scenario: 'api-database', oracleType: 'database-query',
      requiredAssets: [`${table.id} API contract`, `${table.id} database mapping`, 'test database read access'], evidence: [table], blocked: true,
    });
    add('EXP', `验证“${table.label}”导出文件可下载`, '点击对应导出按钮后生成非空 Excel 文件，文件名和扩展名符合规则', {
      dimension: 'export', scenario: 'download', oracleType: 'download-file',
      requiredAssets: [`${table.id} export button selector`, 'download filename contract'], evidence: [table],
    });
    add('EXP', `验证“${table.label}”导出表头`, `Excel 表头及顺序与页面一致：${table.columns.join('、')}`, {
      dimension: 'export', scenario: 'file-columns', oracleType: 'excel-columns',
      requiredAssets: [`${table.id} exported file`, 'export button selector'], evidence: [table],
    });
    add('EXP', `验证“${table.label}”导出数据与页面一致`, '导出行数、主键、日期、金额及 ROI 与当前筛选后的页面数据一致，数值列在 Excel 中为数字类型', {
      dimension: 'export', scenario: 'page-file-consistency', oracleType: 'excel-data',
      requiredAssets: [`${table.id} exported file`, `${table.id} stable selector`, 'normal fixture'], evidence: [table],
    });
  });

  add('PERM', '验证有权限角色可访问页面并查询', '有权限角色可以进入页面、设置筛选并执行查询', {
    dimension: 'permissions', scenario: 'authorized', oracleType: 'role-permission', requiredAssets: ['authorized role browser state', 'role matrix'], blocked: true,
  });
  add('PERM', '验证只读角色的导出权限', '导出按钮按角色矩阵显示或禁用，直接调用导出接口同样受权限控制', {
    dimension: 'permissions', scenario: 'export-permission', oracleType: 'role-permission', requiredAssets: ['read-only role browser state', 'role matrix'], blocked: true,
  });
  add('PERM', '验证无权限角色无法访问目标页面', '无权限角色被阻止访问，页面或接口返回明确的无权限结果', {
    dimension: 'permissions', scenario: 'denied', oracleType: 'permission-denied', requiredAssets: ['unauthorized role browser state', 'role matrix'], blocked: true,
  });

  add('ERR', '验证查询接口返回空数组', '页面展示空状态且不报错，不残留历史查询结果', {
    dimension: 'negative', scenario: 'api-empty', oracleType: 'empty-state', requiredAssets: ['query API contract', 'mock permission'],
  });
  add('ERR', '验证查询接口返回 500', '页面不崩溃，显示失败提示并允许重新查询', {
    dimension: 'negative', scenario: 'api-500', oracleType: 'error-message', requiredAssets: ['query API contract', 'mock permission', 'error message oracle'],
  });
  add('ERR', '验证查询接口超时', '页面显示超时或加载失败提示，加载状态被正确关闭', {
    dimension: 'negative', scenario: 'api-timeout', oracleType: 'error-message', requiredAssets: ['query API contract', 'mock permission', 'timeout oracle'],
  });
  add('ERR', '验证连续点击查询的防重复行为', '不会产生错误叠加、旧请求覆盖新请求或重复渲染', {
    dimension: 'negative', scenario: 'duplicate-submit', oracleType: 'request-order', requiredAssets: ['query selector', 'network observation'],
  });
  add('ERR', '验证剧名/剧 ID 输入特殊字符和超长内容', '输入被安全处理，页面不崩溃，不出现脚本执行或异常 SQL 错误', {
    dimension: 'negative', scenario: 'input-boundary', oracleType: 'validation-and-security', requiredAssets: ['drama input selector', 'input length oracle'], boundaries: ['empty', 'special characters', 'maximum length + 1'],
  });

  const authored = sourceCases(source, targetSystem);
  const authoredIds = new Set(authored.map((item) => item.case_id));
  return {
    cases: [...authored, ...cases.filter((item) => !authoredIds.has(item.case_id))],
    summary: {
      requirement_authored: authored.length,
      knowledge_generated: cases.length,
      total: authored.length + cases.length,
      executable: authored.filter((item) => (item.actions || []).length > 0).length + cases.filter((item) => item.metadata.execution_status === 'executable').length,
      blocked: cases.filter((item) => item.metadata.execution_status === 'blocked').length,
      planned: cases.filter((item) => item.metadata.execution_status === 'not-generated').length,
      by_dimension: [...authored, ...cases].reduce((out, item) => { const key = item.metadata?.dimension || 'business-rule'; out[key] = (out[key] || 0) + 1; return out; }, {}),
    },
    observation,
    classification,
  };
}

module.exports = { buildKnowledgeDrivenCases, caseRecord, visibleTextActions };
