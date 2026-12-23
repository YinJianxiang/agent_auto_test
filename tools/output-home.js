'use strict';
// Read-only inventory: rendering the dashboard must never rebuild or rewrite a report.
const fs = require('node:fs');
const path = require('node:path');
const store = require('./output-store');
const { atomicWrite } = require('./atomic-write');

const collator = new Intl.Collator('zh-CN', { numeric: true });
const byName = (a,b) => collator.compare(b,a);
function epoch(value) {
  if (typeof value === 'number') return new Date(value).getTime() || 0;
  if (typeof value !== 'string') return 0;
  // Zone-less historical timestamps follow the same Shanghai calendar as output-layout.
  if (/^\d{4}-\d\d-\d\d(?:[T ]\d\d:\d\d(?::\d\d(?:\.\d+)?)?)?$/.test(value)) {
    value=(value.length===10 ? value+'T00:00:00' : value.replace(' ','T'))+'+08:00';
  }
  return Date.parse(value) || 0;
}
const array = value => Array.isArray(value) ? value : [];
function stat(file) {
  if (!file) return null;
  try { return fs.lstatSync(file,{throwIfNoEntry:false}); } catch { return null; }
}
// Validate each component, not just the leaf: archives may include directory junctions.
function local(file) {
  let dir = store.OUTPUT;
  const relative = path.relative(dir,file);
  if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) return false;
  for (const segment of relative.split(path.sep)) {
    dir = path.join(dir,segment);
    if (stat(dir)?.isSymbolicLink()) return false;
  }
  return true;
}
function entries(dir) {
  if (!stat(dir)?.isDirectory()) return [];
  try {
    return fs.readdirSync(dir,{withFileTypes:true}).filter(e => !e.isSymbolicLink() && !e.name.startsWith('.') && e.name !== 'node_modules');
  } catch { return []; }
}
function json(file) {
  const s = stat(file);
  if (!s?.isFile() || s.size > 32*1024*1024) return {};
  try { return JSON.parse(fs.readFileSync(file,'utf8').replace(/^\uFEFF/,'')) || {}; } catch { return {}; }
}
function items() {
  const found = new Map();
  const categories = Object.entries(store.categories);
  function add(item,dir) {
    if (!local(dir)) return;
    const first = path.relative(store.OUTPUT,dir).split(path.sep)[0];
    const category = categories.find(([,v])=>first===v)?.[0] ||
      categories.find(([k,v])=>item.category===k || item.category===v)?.[0] || 'requirement';
    const id = process.platform === 'win32' ? dir.toLowerCase() : dir;
    if (!found.has(id)) found.set(id,{...item,dir,directory:store.rel(dir),category});
  }
  for (const item of Object.values(store.registry().requirements)) {
    if (typeof item?.directory==='string' && item.directory) add(item,store.resolve(path.resolve(store.ROOT,item.directory)));
  }
  // Include unregistered local material without synthesising registry entries or IDs.
  for (const [category,folder] of categories) {
    const root = path.join(store.OUTPUT,folder);
    function children(parent) {
      for (const child of entries(parent)) if (child.isDirectory()) {
        const dir=path.join(parent,child.name);
        if (parent===root && category==='requirement' && /^\d{4}-\d{2}$/.test(child.name)) {children(dir);continue;}
        const manifest=json(path.join(dir,'manifest.json'));
        const [key,...title] = child.name.split('_');
        add({category,key:manifest.key || (title.length?key:''),title:manifest.title||title.join('_')||child.name,
          aliases:manifest.aliases,createdAt:manifest.createdAt,updated_at:manifest.updated_at},dir);
      }
    }
    children(root);
  }
  return [...found.values()];
}
function direct(dir,names) {
  return names.map(name=>path.join(dir,name)).find(file=>stat(file)?.isFile());
}
function versions(dir) {
  return entries(dir).filter(e=>e.isDirectory() && /^v\d+/i.test(e.name)).map(e=>path.join(dir,e.name)).sort(byName);
}
function documents(dir) {
  const names=['index.html','document.html','document.md','requirement.md','document.json','evidence.json','README.md'];
  for (const version of [...versions(dir),dir]) {
    const file = direct(version,names);
    if (file) return file;
  }
  return entries(dir).filter(e=>e.isFile() && /\.(md|pdf|docx?|html?)$/i.test(e.name)).map(e=>path.join(dir,e.name)).sort(byName)[0];
}
function caseSource(dir) {
  for (const version of [...versions(dir),dir]) {
    for (const name of ['cases.json','bound.json']) {
      const file=path.join(version,name),source=json(file);
      if (Array.isArray(source.cases)) return {count:source.cases.length,file,updated:epoch(source.updated_at)};
    }
  }
  return {};
}
function runInfo(run,folder) {
  // Old standalone summaries are flat. Export/update times are not execution times.
  const time=epoch(run.last_run_at) || epoch(run.completed_at) || epoch(run.finished_at) || epoch(run.started_at) || (run.last_run_at===null ? 0 : epoch(run.created_at));
  return {id:run.run_id,folder,time,updated:epoch(run.updated_at),outcome:run.summary?.outcome || run.outcome,
    counts:run.summary?.counts || run.counts,count:Array.isArray(run.cases)?run.cases.length:run.case_count};
}
function latestRun(dir,summary) {
  const aggregated = array(summary.runs).filter(Boolean).map(r=>runInfo(r));
  const runs=[];
  for (const e of entries(dir)) {
    if (!e.isDirectory() || e.name==='history') continue;
    const folder=path.join(dir,e.name), run=json(path.join(folder,'summary.json'));
    // The date on a migrated folder may be its archive date. Only use recorded run times.
    const record=runInfo(run,folder);
    if (record.time || record.id || record.outcome || /^\d{8}_\d{6}_\d+$/.test(e.name) || direct(folder,['index.html','report.md','run.yaml'])) {
      runs.push(record);
    }
  }
  // A stale roll-up must not supersede a detailed result for the same Run.
  const byId=new Map(runs.filter(r=>r.id).map(r=>[r.id,r]));
  for (const r of aggregated) {
    const local=byId.get(r.id);
    if (!local) runs.push(r);
    else {
      if (local.time===0 && r.time && !local.outcome) local.time=r.time;
      local.updated=Math.max(local.updated,r.updated);
      if (!local.outcome && !local.counts) Object.assign(local,{outcome:r.outcome,counts:r.counts});
    }
  }
  runs.sort((a,b)=>b.time-a.time || byName(a.folder||'',b.folder||''));
  const current = runs[0] || {};
  const target = current.folder && (direct(current.folder,['index.html','report.md','summary.json','run.yaml']) || current.folder);
  return {...current, target, time:current.time||epoch(summary.last_run_at), updated:runs.reduce((n,r)=>Math.max(n,r.updated),0)};
}
function details(item) {
  const area = name => store.area(item,name);
  const groups = ['docs','cases','runs','reports'].map(area);
  const [docs,cases,runs,reports] = groups.map(dir=>stat(dir)?.isDirectory()?dir:null);
  const summary = reports ? json(path.join(reports,'summary.json')) : {};
  const source = cases ? caseSource(cases) : {};
  const doc = docs && documents(docs);
  const run = latestRun(runs,summary);
  const scopes = array(summary.groups).filter(Boolean);
  const scope = scopes.length===1 ? scopes[0] : null;
  const counts = run.counts || (!run.outcome ? scope?.counts || summary.counts : undefined);
  const values = Object.values(counts||{});
  const total = values.length && values.every(v=>Number.isSafeInteger(v) && v>=0) ? values.reduce((a,b)=>a+b,0) : undefined;
  const count = [source.count,summary.case_count,scope?.cases?.length,scope?.total,run.count,total].find(n=>Number.isSafeInteger(n) && n>=0);
  const outcome = run.outcome || (!run.counts ? summary.outcome : undefined);
  const updated = Math.max(epoch(item.updated_at),epoch(item.updatedAt),epoch(summary.updated_at),run.updated,run.time||0,source.updated||0,
    ...scopes.map(s=>epoch(s.updated_at))) || Math.max(0,...[doc,source.file,run.target,reports && direct(reports,['report.md','summary.json','index.html'])].filter(Boolean).map(f=>stat(f)?.mtimeMs||0)) || epoch(item.createdAt);
  return {...item,updated,time:run.time,count,outcome,counts,scopes:scopes.length,gaps:summary.source_gaps,
    links:[doc||docs, cases && (direct(cases,['index.html']) || (source.file && (direct(cases,[path.relative(cases,source.file)+'.html']) || source.file)) || cases),
      run.target || (runs && (direct(runs,['index.html','report.md','run.yaml']) || runs)),
      (reports && direct(reports,['index.html','report.md','summary.json'])) || direct(item.dir,['index.html','report.md']) || reports]};
}

function rebuildIndex({esc,displayTime,labels,countsText}) {
  if (stat(store.OUTPUT)?.isSymbolicLink() && !store.installedOutput(store.OUTPUT)) throw Error('OUTPUT_ROOT_LINK');
  const file=path.join(store.OUTPUT,'index.html');
  const itemsByDate=items().map(details).sort((a,b)=>b.updated-a.updated || collator.compare(a.key,b.key));
  const categories=Object.entries(store.categories).map(([key,name])=>[key,name.replace(/^\d+-/,'')]);
  const categoryName=Object.fromEntries(categories);
  const time=t=>t?esc(displayTime(t)):'—';
  const link=(target,label)=>{
    if (!target) return `<span class="missing" title="暂无材料">${label}</span>`;
    const href=path.relative(store.OUTPUT,target).split(path.sep).map(encodeURIComponent).join('/');
    return `<a href="${esc(href)}${stat(target)?.isDirectory()?'/':''}">${label}</a>`;
  };
  const rows=itemsByDate.map(item=>{
    const state=item.outcome ? labels[item.outcome]||item.outcome : item.counts ? '已登记' : item.scopes ? `${item.scopes} 个登记范围` : '暂无结果';
    const tone=item.outcome==='PASS'?'good':['ERROR','FAIL','BLOCKED'].includes(item.outcome)?'bad':'';
    const ids=[item.key,store.identity(item.url),...array(item.aliases).filter(id=>typeof id==='string' && /^(?:(?:TAPD-|DING-)[\w-]+|\d+)$/i.test(id))].filter(Boolean);
    return `<tr data-category="${esc(item.category)}"><td class="identity"><strong>${esc(item.title||item.key)}</strong><small>${esc([...new Set(ids)].join(' · ')||'未登记编号')}</small></td>
      <td>${esc(categoryName[item.category])}</td><td class="number">${esc(item.count??'—')}</td>
      <td><b class="${tone}">${esc(state)}</b><small>${esc(countsText(item.counts))}</small>${item.gaps?`<small>历史来源待核实 ${esc(item.gaps)} 轮</small>`:''}</td>
      <td>${time(item.time)}</td><td>${time(item.updated)}</td><td class="links">${['需求文档','测试用例','执行记录','测试报告'].map((label,i)=>link(item.links[i],label)).join('')}</td></tr>`;
  }).join('');
  atomicWrite(file,`<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>测试需求与报告</title>
<style>
*{box-sizing:border-box}body{margin:0 auto;max-width:1500px;padding:clamp(16px,4vw,56px);font:15px/1.6 system-ui,sans-serif;background:#f3f6fa;color:#18334b}h1{font-size:28px;line-height:1.3;margin:0}p,small,.missing{color:#546b80}form{display:flex;gap:12px;align-items:center;flex-wrap:wrap;margin:24px 0 14px}input,select,button{padding:10px 14px;border:1px solid #bacbdb;border-radius:7px;background:white;font:inherit;color:inherit}input{min-width:0;flex:1 1 280px}button{cursor:pointer}button:hover,a:hover{background:#e1efff}main{border:1px solid #d7e1eb;border-radius:12px;overflow:auto;background:white}table{border-collapse:collapse;width:100%;min-width:970px;table-layout:fixed}th,td{text-align:left;padding:14px 12px;border-bottom:1px solid #e4eaf0;overflow-wrap:anywhere}th{background:#e9eff6;font-size:14px}th:first-child{width:23%}th:nth-child(2){width:10%}th:nth-child(3){width:8%}th:nth-child(4){width:17%}th:last-child{width:18%}small{display:block;margin-top:3px}td:nth-child(5),td:nth-child(6){font-variant-numeric:tabular-nums;font-size:14px}a,.missing{display:inline-block;width:50%;padding:3px;color:#065ca5;font-weight:500}.missing{color:#718296;font-weight:400}.good{color:#096a4f}.bad{color:#ad3025}#empty{text-align:center;padding:24px}tr:hover{background:#f8fbff}
</style></head><body><h1>测试需求与报告</h1><p>按最近更新时间排序 · 上海时间。用例数优先取最新清单，缺失时取已登记范围或本轮数量。单轮结果不代表完整需求验收。</p>
<form id="filters"><input id="q" type="search" aria-label="搜索需求名称或编号" placeholder="搜索需求名称或编号"><select id="category" aria-label="业务分类"><option value="">全部业务分类</option>${categories.map(([id,name])=>`<option value="${esc(id)}">${esc(name)}</option>`).join('')}</select><button type="reset">重置</button><output id="count" aria-live="polite"></output></form>
<main><table><thead><tr><th>需求名称 / 编号</th><th>业务分类</th><th>用例数</th><th>执行结果</th><th>最近执行时间</th><th aria-sort="descending">更新时间 ↓</th><th>直接打开</th></tr></thead><tbody>${rows}</tbody></table><p id="empty" hidden>没有匹配的记录</p></main>
<script>
const form=document.getElementById('filters'),q=document.getElementById('q'),category=document.getElementById('category'),rows=[...document.querySelectorAll('tbody tr')];
function filter(){const text=q.value.trim().toLowerCase();let n=0;for(const row of rows){row.hidden=Boolean(category.value&&category.value!==row.dataset.category)||!row.cells[0].textContent.toLowerCase().includes(text);if(!row.hidden)n++}document.getElementById('count').textContent=n+' / '+rows.length+' 项';document.getElementById('empty').hidden=n>0}
form.addEventListener('submit',e=>e.preventDefault());q.addEventListener('input',filter);category.addEventListener('change',filter);form.addEventListener('reset',()=>{q.value='';category.value='';filter()});filter();
</script></body></html>`);
  return file;
}
module.exports={rebuildIndex};
