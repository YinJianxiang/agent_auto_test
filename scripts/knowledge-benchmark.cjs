'use strict';

// Offline routing audit. Labels are historical source paths, not generated index IDs.
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const kb = 'docs/business-knowledge/';
const entry = `${kb}README.md`;
const metrics = `${kb}dashboards/client-key-behavior-metrics.md`;
const ks = `${kb}control/kuaishou/README.md`;
const app = 'docs/test-data/assets/client-app-import.md';
const review = `${kb}other/material-review.md`;
const cases = [
  ['tt', '头条广告管控：客户端付费单书剧当日预估 ROI 刷新范围', ['control'], [`${kb}control/bytedance/client-pre-roi-refresh.md`]],
  ['ks', '快手客户端免费短剧管控，整体ROI阈值0.8表示多少？', ['control'], [ks]],
  ['batch', '头条智擎版自动化投放：素材圈选与项目分配', ['batch-creation'], [`${kb}batch-creation/std-auto-material-selection.md`]],
  ['r3', '从看板入口配置R3素材起量，预算异常要拦截吗？', ['batch-creation'], [`${kb}batch-creation/r3-material-boost.md`]],
  ['dashboard', '客户端免费短剧看板小时关键行为率分子取什么？', ['dashboard'], [metrics]],
  ['top', '字节盯盘管理者消耗TOP10与数据透视表的ROI口径', ['dashboard'], [`${kb}dashboards/bytedance/top-drama.md`]],
  ['material', '头条外采素材审核，按剧导出和去审核上下文', ['material'], [review]],
  ['ai', 'AI问数：新媒体免费短剧支持R3项目数吗？', ['ai'], [`${kb}ai/ask-number.md`]],
  ['asset', '3101 客户端 APP 资产导入，模板账号列怎么填？', ['asset'], [app]],
  ['cross', '快手客户端免费短剧管控的ROI阈值与看板关键行为率分别怎么验？', ['control', 'dashboard'], [ks, metrics]],
  ['none', '仓库冷链温度计校准周期', [], []],
];

const publicDoc = file => /^(?:docs\/(?:business-knowledge|test-data|case-templates|runtime)|skills)\/[\w\-\u4e00-\u9fff/]+\.md$/.test(file);
function read(file) {
  if (!publicDoc(file)) {
    throw new Error(`Unexpected benchmark source: ${file}`);
  }
  const target = path.join(root, file);
  if (fs.realpathSync(target) !== target) throw new Error(`Unexpected symlink: ${file}`);
  return fs.readFileSync(target, 'utf8').replace(/\r\n?/g, '\n');
}

// Search only old navigation pages. Never follow links to local evidence or requirements.
function links(file) {
  const refs = read(file).matchAll(/\]\(<?([^<>\s)]+\.md)>?\)/g);
  return new Set(Array.from(refs, m => path.posix.join(path.posix.dirname(file), m[1])));
}

function oldRoute(file) {
  if (links(entry).has(file)) return [entry];
  const dir = path.posix.dirname(file);
  const route = [entry];
  for (const index of [`${path.posix.dirname(dir)}/README.md`, `${dir}/README.md`]) {
    if (index !== entry && links(route.at(-1)).has(index)) route.push(index);
    if (links(route.at(-1)).has(file)) return route;
  }
  throw new Error(`Broken historical navigation: ${file}`);
}

function measure(files, payload = '') {
  const text = [payload, ...files.map(read)].join('');
  const chars = Array.from(text).length;
  const ascii = text.match(/[\x00-\x7f]/g)?.length || 0;
  return { files: files.length, chars, estimatedTokens: Math.ceil(chars - ascii + ascii / 4) };
}

const baselineOnly = process.argv.includes('--baseline-only');
const context = baselineOnly ? null : require('../tools/knowledge/context').context;
const unique = values => [...new Set(values)];
const rows = cases.map(([id, query, modules, gold]) => {
  const expected = modules.map(m => `${m}-testing`).sort();
  const navigation = unique([entry, ...gold.flatMap(oldRoute)]);
  const direct = gold.filter(file => links(entry).has(file));
  const row = { id, query, expected, gold, direct, navigation,
    oldNavigation: measure(navigation), oldReviewed: measure(unique([...navigation, ...gold])) };
  if (baselineOnly) return row;

  const result = context({ root, query, stage: 'design' });
  const payload = JSON.stringify(result);
  const skills = unique(result.skills.map(s => s.name)).sort();
  const skillFiles = unique(result.skills.map(s => s.path));
  const candidates = unique(result.items.filter(i => i.type !== 'history').map(i => i.path).filter(publicDoc));
  const history = result.items.filter(i => i.type === 'history').length;
  const hits = gold.filter(file => candidates.includes(file));
  const exact = JSON.stringify(skills) === JSON.stringify(expected);
  const ok = exact && hits.length === gold.length && (gold.length > 0 || !result.items.length);
  return { ...row, version: result.version, skills, candidates, hits, exact, ok,
    items: result.items.length, history, warnings: result.warnings.length, gaps: result.gaps.length,
    newResponse: measure([], payload), newNavigation: measure(skillFiles, payload),
    newReviewed: measure(unique([...skillFiles, ...gold]), payload),
    newAll: measure(unique([...skillFiles, ...candidates]), payload) };
});

const sum = fn => rows.reduce((n, row) => n + Number(fn(row)), 0);
const totals = { queries: rows.length, targets: sum(r => r.gold.length), directLinks: sum(r => r.direct.length) };
if (!baselineOnly) Object.assign(totals, { exactSkills: sum(r => r.exact), hits: sum(r => r.hits.length),
  items: sum(r => r.items), history: sum(r => r.history), candidates: sum(r => r.candidates.length), passed: sum(r => r.ok) });
for (const key of ['oldNavigation', 'oldReviewed', 'newResponse', 'newNavigation', 'newReviewed', 'newAll']) {
  if (rows[0][key]) totals[key] = Object.fromEntries(['files', 'chars', 'estimatedTokens'].map(k => [k, sum(r => r[key][k])]));
}
if (process.argv.includes('--update-report')) {
  if (baselineOnly) throw Error('Updating the report requires both routes');
  const report = path.join(root, 'docs/knowledge-benchmark.md');
  const original = fs.readFileSync(report, 'utf8');
  const section = /<!-- benchmark:start -->[\s\S]*?<!-- benchmark:end -->/;
  if (!section.test(original)) throw Error('Missing benchmark report markers');
  const delta = (k, next = totals.newReviewed) => ((next[k] / totals.oldReviewed[k] - 1) * 100).toFixed(1) + '%';
  const { queries, targets, directLinks, exactSkills, hits, passed, items, history, candidates } = totals;
  const lines = [
    '<!-- benchmark:start -->',
    `## ${new Date().toLocaleDateString('sv-SE')} 本机离线实测`, '',
    `一级索引直接链接 ${directLinks}/${targets}，沿索引可达 ${targets}/${targets}。新路由技能集合完全一致 ${exactSkills}/${queries}，目标原文命中 ${hits}/${targets}，综合通过 ${passed}/${queries}。返回 ${items} 条，含本机历史摘要 ${history} 条、可展开文档 ${candidates} 篇次。`, '',
    `| ${queries} 问累计 | 完整文档篇次 | 字符 | 估算 Token |`, '|---|---:|---:|---:|',
    ...Object.entries(totals).filter(([, v]) => typeof v === 'object').map(([k, v]) =>
      `| ${k} | ${v.files} | ${v.chars.toLocaleString('en-US')} | ${v.estimatedTokens.toLocaleString('en-US')} |`), '',
    `与旧同原文审阅相比，新同原文审阅的字符变化 ${delta('chars')}，估算 Token 变化 ${delta('estimatedTokens')}；若展开全部候选文档，估算 Token 变化 ${delta('estimatedTokens', totals.newAll)}。`, '',
    '| 问题 | 通过 | 原文命中 | 返回条目 | 警告 | 缺口 |', '|---|---|---:|---:|---:|---:|',
    ...rows.map(r => `| ${r.id} | ${r.ok ? '是' : '否'} | ${r.gold.length ? `${r.hits.length}/${r.gold.length}` : '—'} | ${r.items} | ${r.warnings} | ${r.gaps} |`),
    '<!-- benchmark:end -->',
  ];
  fs.writeFileSync(report, original.replace(section, lines.join(original.includes('\r\n') ? '\r\n' : '\n')));
}
console.log(JSON.stringify({ totals, rows }, null, 2));
