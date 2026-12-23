'use strict';

// Local discovery only. Neither the generated case nor its review is safe to quote.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const store = require('../output-store');
const { atomicWrite } = require('../atomic-write');
const { qualityIssues } = require('../first-generation-quality');
const { caseDesignRevision } = require('../requirement-understanding');
const { route, business, platforms } = require('./scope');

const methods = {
  control: ['管控', '隔离同类对象，配置并定向触发；对照命中与排除清单核验最终对象，按范围复核媒体状态'],
  'batch-creation': ['批创', '准备匹配账户与资产，冻结分配清单；分开核对配置回显、创建批次和媒体产物'],
  dashboard: ['看板', '准备相邻小时不同分母的样本，分别查询日和小时；独立重算指标并核对对象归属'],
  material: ['素材', '准备归属或状态不同的素材，按实际入口操作；分别回查登记、审核和目标端可用性'],
  asset: ['资产', '准备同组织与跨组织对照，按账户查询；核对授权交集和实际可用范围'],
  ai: ['AI问数', '准备独立业务基准与歧义对照，分轮提问；分开检查数值、语义及可见过程证据'],
};
const topics = ['自动暂停','自动删除','单书剧','调价','消耗','筛选','圈选','素材分配','投放','书单','提取','删除','创建','回显','小时','汇总','导出','排序','关键行为','上传','审核','推送','排行榜','授权','导入','权限','歧义','去重','比率','同义改写'];
const hash = value => crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex').slice(0, 24);

function project(c, requirement, title) {
  const m = c?.metadata, q = m?.first_generation_review;
  if (typeof c?.case_id !== 'string' || !c.case_id.trim() || m?.design_status !== 'reviewed' || q?.version !== 2 || !m.first_generation_review_required ||
      !Array.isArray(m.rule_ids) || !m.rule_ids.length || !Array.isArray(c.steps) || !c.steps.length ||
      qualityIssues(c).length || m.design_revision !== caseDesignRevision(c)) return [];
  const formal = q.checks.filter(x => x.origin === 'requirement');
  if (!formal.length) return [];
  const { entry, object, business_line, content_type } = q.scenario;
  const scenario = [entry, object, business_line, content_type, c.title, q.objective].join(' ');
  const { modules, media, lines } = route(scenario);
  const actions = [scenario, ...formal.map(x => x.operation_path.action)].join(' ');
  const tags = topics.filter(t => actions.includes(t));
  // The requirement title may suggest a module but never supplies assertions or identifiers.
  return (modules.length ? modules : route(title).modules).map(module => ({
    key: hash(requirement).slice(0, 12) + hash([requirement, c.case_id, module]).slice(0, 12), module, media, lines, tags,
  }));
}

// Re-project even on cache hits: a corrupt cache must not introduce arbitrary strings.
function render(row, version) {
  if (typeof row?.key !== 'string' || !/^[a-f0-9]{24}$/.test(row.key) ||
      typeof row.module !== 'string' || !Object.hasOwn(methods, row.module)) return [];
  const { module } = row, [label, method] = methods[module];
  const allowed = (values, keys) => keys.filter(k => Array.isArray(values) && values.includes(k));
  const media = allowed(row.media, Object.keys(platforms)), lines = allowed(row.lines, Object.keys(business));
  const title = [label, ...allowed(row.tags, topics)].join(' · ');
  const summary = `${title}（历史逐例审阅线索）；可参考方法：${method}。按本次需求重验规则、页面与媒体差异。`;
  return [{ id: `history-${row.key}`, title, summary, path: `docs/case-templates/${module}/scenario.md`,
    module, media, lines, version, text: [...media, ...lines, summary].join(' ') }];
}

function local(base, file) {
  const relative = path.relative(base, file);
  if (!relative || path.isAbsolute(relative) || relative.split(path.sep).includes('..')) return false;
  let dir = base;
  for (const segment of relative.split(path.sep)) {
    dir = path.join(dir, segment);
    if (fs.lstatSync(dir, { throwIfNoEntry: false })?.isSymbolicLink() && !store.installedOutput(dir)) return false;
  }
  return true;
}

function latest(item, base, previous, next) {
  const dir = path.resolve(base, item.directory);
  if (!local(base, dir) || !local(path.join(base, 'output'), dir)) return [];
  const cases = store.area(dir, 'cases');
  if (!local(dir, cases)) return [];
  const versions = fs.readdirSync(cases).filter(v => /^v\d{1,9}$/.test(v))
    .sort((a, b) => Number(b.slice(1)) - Number(a.slice(1)));
  for (const version of versions) {
    const file = path.join(cases, version, 'cases.json');
    if (!local(cases, file)) continue;
    const stat = fs.statSync(file, { throwIfNoEntry: false });
    if (!stat?.isFile() || !stat.size) continue;
    if (stat.size > 16 * 1024 * 1024) return [];
    const stamp = hash([2, file, item.key, item.title, stat.ino, stat.size, stat.mtimeMs, stat.ctimeMs]);
    let batch = previous[stamp];
    if (!Array.isArray(batch?.rows)) {
      const { cases: list } = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (!Array.isArray(list)) return [];
      const rows = list.flatMap(c => {
        try { return project(c, item.key, item.title); } catch { return []; }
      });
      batch = { empty: !list.length, rows };
    }
    next[stamp] = batch;
    // Never substitute older reviewed cases for an unreviewed new draft.
    if (!batch.empty) return batch.rows.flatMap(row => render(row, version));
  }
  return [];
}

function history(root = store.ROOT) {
  const projectRoot = path.resolve(root);
  const registry = projectRoot === store.ROOT ? store.registryFile : path.join(projectRoot, '.test-workbench/local/output-registry.json');
  const base = path.resolve(path.dirname(registry), '../..');
  const cache = path.join(path.dirname(registry), 'history-methods-v1.json');
  let items, previous = {};
  try {
    if (!local(projectRoot, registry)) return [];
    const state = projectRoot === store.ROOT ? store.registry() : JSON.parse(fs.readFileSync(registry, 'utf8'));
    items = Object.values(state.requirements);
  } catch { return []; }
  const cacheable = local(base, cache);
  try { if (cacheable) previous = JSON.parse(fs.readFileSync(cache, 'utf8')) || {}; } catch { /* cold cache */ }
  const next = {}, rows = [];
  for (const item of items) {
    if (item?.category !== 'requirement' || !item.key || !item.directory) continue;
    try { rows.push(...latest(item, base, previous, next)); } catch { /* isolated missing or unreadable artifact */ }
  }
  if (cacheable && JSON.stringify(previous) !== JSON.stringify(next)) {
    try { atomicWrite(cache, JSON.stringify(next)); } catch { /* read-only project */ }
  }
  return rows;
}

module.exports = { history };
