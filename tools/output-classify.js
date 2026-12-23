'use strict';
const fs = require('node:fs');
const path = require('node:path');
const {identity, normalize} = require('./output-layout');

// Only inspect the supplied inventory, never discover additional files through links.
function snapshot(dir, file) {
  const parts = file.split('/');
  if (parts.some(p => !p || p === '.' || p === '..' || /[:\\]/.test(p))) return;
  let current = dir;
  for (const part of parts) {
    if (!fs.lstatSync(current).isDirectory()) return;
    current = path.join(current, part);
  }
  const stat = fs.lstatSync(current);
  if (!stat.isFile() || stat.size > 32 * 1024 * 1024) return;
  try { return JSON.parse(fs.readFileSync(current, 'utf8').replace(/^\uFEFF/, '')); }
  catch (error) { if (!(error instanceof SyntaxError)) throw error; }
}

const clean = value => typeof value === 'string' ? value.trim().replace(/\s+/gu, ' ') : '';
const titleOf = doc => clean(doc?.meta?.title) || clean(doc?.title);
const source = doc => doc?.meta?.url || doc?.url;

function classify(item, dir, files) {
  const {key, title, category} = normalize(item);
  const result = {title, category};
  if (category === 'internal' || /^Local (?:framework fixtures|workflow completion)$/i.test(title)) {
    return {...result, category:'internal'};
  }
  const docs = files.filter(f => /(?:^|\/)(?:document|(?:tapd-\d+|dingtalk-[\w-]+)(?:\.harness)?|child-\d+)\.json$/i.test(f))
    .filter(f => !/^(?:0[345]-|02-测试用例\/)/.test(f))
    .sort((a,b) => b.localeCompare(a,'en',{numeric:true}));
  const links = new Map();
  let primaryTitle;
  for (const file of docs) {
    const data = snapshot(dir, file);
    const records = data?.requirement_documents ?? [data?.source?.story_id ? data.source : data];
    if (!Array.isArray(records)) continue;
    const root = records.find(d => d && !d.parent_id && identity(source(d)) === key);
    if (!root || !titleOf(root)) continue;
    primaryTitle ||= titleOf(root);
    if (!item.url && /^https?:\/\//i.test(source(root))) result.url ||= source(root);
    // A matching caption alone is not identity. Legacy nested_urls may be shared
    // by several stories; only accept an explicit, single parent-child edge.
    if (!/^TAPD-\d{19}$/.test(key) || !root.id) continue;
    const children = records.filter(d => d?.parent_id === root.id);
    if (children.length !== 1 || titleOf(children[0]) !== titleOf(root)) continue;
    const alias = identity(source(children[0]));
    if (alias?.startsWith('DING-') && !links.has(alias)) links.set(alias, file);
  }
  if (links.size === 1) {
    const [[alias, proof]] = links;
    result.aliases = [alias];
    result.proof = proof;
  }
  if (!primaryTitle && /^(?:关联钉钉需求文档|r3-material-boost-|top-drama-test-cases-)/i.test(title)) {
    const file = files.find(f => /\/history\/(?:sources\/[^/]+|top-drama-test-cases-[^/]+\/cases)\.json$/i.test(f));
    if (file) primaryTitle = titleOf(snapshot(dir, file));
  }
  result.title = primaryTitle || title;
  const tested = files.some(f => /^(?:04-runs|03-执行记录)\/|^(?:03-cases|02-测试用例)\/(?:v\d+|history)\//.test(f));
  if (/慢接口专项治理|慢请求优化|AI问数.*评测|^2781-(?:locust|timing)-/i.test(`${title} ${result.title}`)) {
    result.category = 'special';
    if (/AI问数.*评测/i.test(title)) result.title = title;
  } else if (!item.category) {
    if (/独立造数|独立数据验证|seeded validation/i.test(title)) result.category = 'data';
    else if (/^LOCAL-/.test(key)) result.category = 'archive';
    else if (!tested && !links.size && /需求分析|需求解析|关联核对|评阅|格式参考|需求查询/.test(title)) result.category = 'analysis';
  }
  return result;
}

module.exports = {classify};
