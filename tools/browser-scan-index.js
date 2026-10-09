'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { ROOT, ensureDir, nowIso, readDocument, writeDocument } = require('./common');

function parseArgs(argv) {
  const out = { _: [] };
  for (let index = 0; index < argv.length; index += 1) {
    const value = argv[index];
    if (!value.startsWith('--')) {
      out._.push(value);
      continue;
    }
    const key = value.slice(2);
    const next = argv[index + 1];
    if (!next || next.startsWith('--')) out[key] = true;
    else {
      out[key] = next;
      index += 1;
    }
  }
  return out;
}

function text(value) {
  return String(value || '').replace(/\s+/g, ' ').trim();
}

function unique(values) {
  return [...new Set(values.filter(Boolean))];
}

function slug(value, fallback = 'page') {
  const normalized = text(value)
    .toLowerCase()
    .replace(/^https?:\/\//, '')
    .replace(/[^a-z0-9\u4e00-\u9fa5]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return normalized || fallback;
}

function routeOf(url) {
  try {
    const parsed = new URL(url);
    return `${parsed.pathname}${parsed.hash || ''}`;
  } catch {
    return text(url);
  }
}

function normalizeControl(control = {}) {
  return {
    type: text(control.type || control.role || 'unknown'),
    label: text(control.label || control.name || control.text || control.placeholder),
    selector_hint: text(control.selector_hint || control.test_id || control.aria_label),
    required: control.required === true,
    disabled: control.disabled === true,
    options: unique((control.options || []).map(text)),
  };
}

function normalizePage(page = {}, index = 0) {
  const url = text(page.url);
  const route = text(page.route) || routeOf(url);
  const title = text(page.title || page.name || page.heading || route || `页面${index + 1}`);
  return {
    page_id: text(page.page_id) || slug(`${title}-${route}`, `page-${index + 1}`),
    title,
    url,
    route,
    system: text(page.system),
    menu_path: unique((page.menu_path || []).map(text)),
    parent_page_id: text(page.parent_page_id),
    headings: unique((page.headings || []).map(text)),
    controls: (page.controls || []).map(normalizeControl).filter((item) => item.label || item.type !== 'unknown'),
    forms: page.forms || [],
    tables: page.tables || [],
    dialogs: page.dialogs || [],
    links: page.links || [],
    network: (page.network || page.network_requests || []).map((item) => ({
      method: text(item.method || 'GET').toUpperCase(),
      url: text(item.url),
      resource_type: text(item.resource_type || item.type),
      status: item.status ?? null,
      triggered_by: text(item.triggered_by),
    })).filter((item) => item.url),
    errors: page.errors || [],
    scan_status: text(page.scan_status || 'observed'),
    evidence: page.evidence || [],
  };
}

function buildEdges(raw, pages) {
  const idsByRoute = new Map(pages.map((page) => [page.route, page.page_id]));
  const edges = [];
  for (const edge of raw.navigation_edges || []) {
    edges.push({
      from: text(edge.from || edge.source),
      to: text(edge.to || edge.target),
      action: text(edge.action || edge.label || 'navigate'),
      confidence: text(edge.confidence || 'observed'),
    });
  }
  for (const page of pages) {
    if (page.parent_page_id) {
      edges.push({ from: page.parent_page_id, to: page.page_id, action: page.menu_path.at(-1) || 'navigate', confidence: 'observed' });
    }
    for (const link of page.links) {
      const targetRoute = text(link.route) || routeOf(link.url);
      const target = idsByRoute.get(targetRoute);
      if (target && target !== page.page_id) {
        edges.push({ from: page.page_id, to: target, action: text(link.text || link.label || 'navigate'), confidence: 'observed' });
      }
    }
  }
  const seen = new Set();
  return edges.filter((edge) => {
    if (!edge.from || !edge.to) return false;
    const key = `${edge.from}|${edge.to}|${edge.action}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function buildApiMappings(pages) {
  const mappings = [];
  for (const page of pages) {
    for (const request of page.network) {
      mappings.push({
        page_id: page.page_id,
        page_title: page.title,
        route: page.route,
        method: request.method,
        url: request.url,
        triggered_by: request.triggered_by,
        confidence: 'observed',
      });
    }
  }
  const seen = new Set();
  return mappings.filter((item) => {
    const key = `${item.page_id}|${item.method}|${item.url}|${item.triggered_by}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function renderTree(pages) {
  const lines = [];
  const seen = new Set();
  for (const page of pages) {
    const pathItems = page.menu_path.length ? page.menu_path : [page.title];
    let prefix = '';
    pathItems.forEach((item, index) => {
      prefix = `${prefix}/${item}`;
      if (seen.has(prefix)) return;
      seen.add(prefix);
      lines.push(`${'  '.repeat(index)}- ${item}`);
    });
  }
  return lines.length ? lines.join('\n') : '- 未采集到菜单层级';
}

function renderArchitecture(raw, pages, edges, apiMappings) {
  const controls = pages.reduce((sum, page) => sum + page.controls.length, 0);
  const tables = pages.reduce((sum, page) => sum + page.tables.length, 0);
  const dialogs = pages.reduce((sum, page) => sum + page.dialogs.length, 0);
  const errors = pages.reduce((sum, page) => sum + page.errors.length, 0);
  const lines = [
    '# 智投系统浏览器运行时架构',
    '',
    `- 扫描批次：${raw.scan_id || 'unknown'}`,
    `- 扫描时间：${raw.completed_at || raw.captured_at || nowIso()}`,
    `- 扫描模式：${raw.scan_mode || 'full-safe'}`,
    `- 入口地址：${raw.entry_url || ''}`,
    `- 登录角色：${raw.actor?.label || raw.actor?.role || '当前登录账号'}`,
    `- 页面数量：${pages.length}`,
    `- 页面关系：${edges.length}`,
    `- 控件数量：${controls}`,
    `- 表格数量：${tables}`,
    `- 弹窗数量：${dialogs}`,
    `- 页面/API 观测关系：${apiMappings.length}`,
    `- 页面错误数量：${errors}`,
    '',
    '## 扫描边界',
    '',
    '- “全量”表示当前账号、当前测试环境下所有可到达菜单和页面。',
    '- 默认只执行导航、菜单展开、Tab 切换和只读弹窗打开，不提交表单、不删除数据、不启动投放。',
    '- 动态权限页面、依赖特定业务数据的入口和其他角色页面，需要用对应账号补扫。',
    '',
    '## 导航架构',
    '',
    renderTree(pages),
    '',
    '## 页面目录',
    '',
    '| 页面 | 路由 | 菜单路径 | 控件 | 表格 | API | 状态 |',
    '|---|---|---|---:|---:|---:|---|',
  ];
  for (const page of pages) {
    lines.push(`| ${page.title || page.page_id} | \`${page.route}\` | ${page.menu_path.join(' > ')} | ${page.controls.length} | ${page.tables.length} | ${page.network.length} | ${page.scan_status} |`);
  }
  lines.push('', '## 页面—操作—接口链路', '');
  if (!apiMappings.length) lines.push('- 本次未采集到可识别的网络请求。');
  else {
    for (const item of apiMappings) {
      lines.push(`- **${item.page_title}** \`${item.route}\` → ${item.triggered_by || '页面加载/导航'} → \`${item.method} ${item.url}\``);
    }
  }
  lines.push('', '## 未覆盖与异常', '');
  const limits = raw.coverage?.limits || raw.limits || [];
  if (!limits.length && !errors) lines.push('- 未记录显式异常；仍需结合源码路径索引检查隐藏入口和异步流程。');
  for (const item of limits) lines.push(`- ${text(item)}`);
  for (const page of pages) for (const error of page.errors) lines.push(`- ${page.title}：${text(error.message || error)}`);
  lines.push('', '## 与源码索引的合并方式', '', '```text', '菜单/页面 → 页面动作 → 浏览器观测 API → 后端 Controller → Service → Mapper/Remote/MQ/Job', '```', '');
  return `${lines.join('\n')}\n`;
}

function buildIndex(rawFile, outputRoot) {
  const raw = readDocument(rawFile);
  const pages = (raw.pages || []).map(normalizePage);
  const edges = buildEdges(raw, pages);
  const apiMappings = buildApiMappings(pages);
  const capturedAt = raw.completed_at || raw.captured_at || nowIso();
  const runId = raw.scan_id || `browser-scan-${capturedAt.replace(/[^0-9]/g, '').slice(0, 14)}`;
  const root = path.resolve(outputRoot);
  const runRoot = path.join(root, 'runs', runId);
  const currentRoot = path.join(root, 'current');
  const manifest = {
    schema_version: 1,
    scan_id: runId,
    scan_mode: raw.scan_mode || 'full-safe',
    entry_url: raw.entry_url || '',
    captured_at: capturedAt,
    actor: raw.actor || {},
    coverage: raw.coverage || {},
    statistics: {
      pages: pages.length,
      navigation_edges: edges.length,
      controls: pages.reduce((sum, page) => sum + page.controls.length, 0),
      tables: pages.reduce((sum, page) => sum + page.tables.length, 0),
      dialogs: pages.reduce((sum, page) => sum + page.dialogs.length, 0),
      api_mappings: apiMappings.length,
      errors: pages.reduce((sum, page) => sum + page.errors.length, 0),
    },
  };
  const artifacts = {
    'scan-manifest.json': manifest,
    'pages.json': { schema_version: 1, scan_id: runId, pages },
    'navigation.json': { schema_version: 1, scan_id: runId, edges },
    'controls.json': { schema_version: 1, scan_id: runId, pages: pages.map((page) => ({ page_id: page.page_id, title: page.title, route: page.route, controls: page.controls, forms: page.forms, tables: page.tables, dialogs: page.dialogs })) },
    'api-mappings.json': { schema_version: 1, scan_id: runId, mappings: apiMappings },
  };
  ensureDir(runRoot);
  ensureDir(currentRoot);
  for (const [name, value] of Object.entries(artifacts)) {
    writeDocument(path.join(runRoot, name), value);
    writeDocument(path.join(currentRoot, name), value);
  }
  const architecture = renderArchitecture({ ...raw, scan_id: runId, completed_at: capturedAt }, pages, edges, apiMappings);
  fs.writeFileSync(path.join(runRoot, 'architecture.md'), architecture, 'utf8');
  fs.writeFileSync(path.join(currentRoot, 'architecture.md'), architecture, 'utf8');
  writeDocument(path.join(runRoot, 'raw-scan.json'), raw);
  return { run_id: runId, run_root: runRoot, current_root: currentRoot, manifest };
}

function main() {
  const cli = parseArgs(process.argv.slice(2));
  const command = cli._[0];
  if (command !== 'build' || !cli.input) {
    console.error('Usage: node tools/browser-scan-index.js build --input <raw-scan.json> [--output <directory>]');
    process.exitCode = 1;
    return;
  }
  try {
    const result = buildIndex(path.resolve(cli.input), path.resolve(cli.output || path.join(ROOT, 'projects', 'market-system', 'browser-scan')));
    console.log(JSON.stringify(result, null, 2));
  } catch (error) {
    console.error(error.stack || error.message);
    process.exitCode = 1;
  }
}

if (require.main === module) main();
module.exports = { buildIndex, normalizePage, buildEdges, buildApiMappings, renderArchitecture };
