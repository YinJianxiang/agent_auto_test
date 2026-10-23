'use strict';

function caseRecord(id, title, expected, options = {}) {
  return { case_id: id, title, steps: options.steps || [title], expected,
    actions: options.actions || [], boundaries: [], metadata: {
      generated_type: 'page-observation-smoke', dimension: options.dimension || 'structure',
      scenario: options.scenario || 'observed', oracle_type: 'browser-observation',
      plan_status: 'planned', execution_status: options.actions?.length ? 'executable' : 'not-generated',
      required_assets: options.requiredAssets || [], evidence: options.evidence || [],
      target_system: options.targetSystem, require_system_classification: true,
      verification: { level: 'smoke', limitations: ['只核对已观察到的页面特征，不把页面现状作为业务验收规则'] } } };
}

function pageActions(observation, targetSystem) {
  const actions = [{ action: 'goto-system', system: targetSystem }];
  if (observation?.route) actions.push({ action: 'expect-url', includes: observation.route.replace(/^#/, '') });
  return actions;
}

function visibleTextActions(observation, targetSystem, texts) {
  return [...pageActions(observation, targetSystem), ...texts.filter(Boolean).map(text => ({ action: 'expect-text', selector: 'body', text }))];
}

function buildKnowledgeDrivenCases(source, knowledge, classification, targetSystem) {
  const sameSystem = (knowledge?.facts?.browser_observations || []).filter(item => item.system === targetSystem);
  const requested = source.metadata?.target_page || source.metadata?.route;
  const matching = requested ? sameSystem.filter(item => [item.id, item.page_id, item.route].includes(requested)) : sameSystem;
  const observation = matching.length === 1 ? matching[0] : null;
  const authored = (source.cases || []).map((item, index) => ({ ...item, case_id: item.case_id || `requirement-${index + 1}`,
    metadata: { ...item.metadata, target_system: item.metadata?.target_system || targetSystem, require_system_classification: true } }));
  const observed = [], questions = [];
  const add = (id, title, expected, actions, evidence, dimension = 'structure') => observed.push(caseRecord(id, title, expected,
    { actions, evidence, dimension, targetSystem }));
  if (observation) {
    add('KD-OBSERVED-PAGE', '核对已观察页面的路由与标题', `观察基线：${[observation.route, observation.title].filter(Boolean).join('；')}`,
      visibleTextActions(observation, targetSystem, [observation.title]), [observation.route, observation.title].filter(Boolean), 'navigation');
    (observation.controls || []).forEach((control, index) => {
      if (!control.label) return;
      add(`KD-OBSERVED-CONTROL-${index + 1}`, `核对已观察控件“${control.label}”`, `观察基线：存在“${control.label}”`,
        visibleTextActions(observation, targetSystem, [control.label]), [control]);
      if (control.type !== 'button') questions.push({ id: `FILTER-${index + 1}`, subject: control.label, status: 'needs-rule',
        question: '需求是否规定输入范围、匹配方式、默认值或边界？取得有出处的精确预期后再生成业务用例。' });
      if (/导出|下载/.test(control.label)) questions.push({ id: `EXPORT-${index + 1}`, subject: control.label, status: 'needs-rule',
        question: '核对当前需求的文件格式、列、顺序、数据范围与数值规则；不能从页面表格推定导出契约。' });
    });
    (observation.tables || []).forEach((table, index) => {
      if (!table.columns?.length) return;
      add(`KD-OBSERVED-TABLE-${index + 1}`, `核对已观察表格“${table.label || table.id}”的字段文字`,
        `观察基线：字段文字${table.columns.join('、')}；本检查未验证列顺序、记录或计算`,
        visibleTextActions(observation, targetSystem, table.columns), [table]);
      questions.push({ id: `DATA-${index + 1}`, subject: table.id, status: 'needs-rule',
        question: '核对主键、字段含义、计算与独立数据样本；不从观察列名补出日期、金额或ROI规则。' });
    });
  } else questions.push({ id: 'PAGE', status: 'needs-page-evidence',
    question: matching.length > 1 ? '目标系统有多个页面观察，需明确页面标识，不能取首项。' : '缺少目标页面观察，需补充后再生成页面冒烟检查。' });
  const authoredIds = new Set(authored.map(item => item.case_id));
  const cases = [...authored, ...observed.filter(item => !authoredIds.has(item.case_id))];
  return { cases, review_points: questions, observation, classification,
    summary: { requirement_authored: authored.length, knowledge_generated: cases.length - authored.length,
      total: cases.length, executable: cases.filter(item => item.actions?.length).length, blocked: 0,
      planned: cases.filter(item => !item.actions?.length).length,
      by_dimension: cases.reduce((out, item) => { const key = item.metadata?.dimension || 'business-rule'; out[key] = (out[key] || 0) + 1; return out; }, {}) } };
}

module.exports = { buildKnowledgeDrivenCases, caseRecord, visibleTextActions };
