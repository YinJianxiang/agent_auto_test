'use strict';

const fs = require('node:fs');
const path = require('node:path');
const {createHash} = require('node:crypto');
const {atomicWrite} = require('../atomic-write');
const {modules,route,classify,normalize,business,platforms,canonical,annotations} = require('./scope');
const hash = data => createHash('sha256').update(data).digest('hex');
const codeSchema = hash(['index.js','scope.js'].map(f=>fs.readFileSync(path.join(__dirname,f),'utf8')).join('\n'));
const cacheDir = root => path.join(root,'.test-workbench','knowledge');
const sensitive = /(?:password|passwd|secret|access[_-]?token|cookie|authorization|账号|账户ID|业务ID|advertiser_id|account_id|project_id)["']?\s*[:=：]\s*["']?[\w.+@-]{5,}|\bBearer\s+[\w.-]{10,}|BEGIN [A-Z ]*PRIVATE KEY|\b1[3-9]\d{9}\b|[\w.-]+@[\w.-]+\.\w{2,}/i;
const privateLine = /https?:\/\/|[a-z]:[\\/]|\d{7,}|(?:output|\.test-workbench)[\\/]/i;
function safeText(s) {
  return String(s).split(/\r?\n/).filter(line=>!sensitive.test(line) && !privateLine.test(line)).join('\n');
}
function readCache(file) {
  try {
    const {data,digest} = JSON.parse(fs.readFileSync(file,'utf8'));
    if (digest===hash(JSON.stringify(data))) return data;
  } catch { /* Missing or interrupted cache: rebuild from sources. */ }
}
function saveCache(file,data) {
  atomicWrite(file,JSON.stringify({data,digest:hash(JSON.stringify(data))}));
}
function files(root,dir) {
  const folder = path.join(root,dir);
  if (!fs.existsSync(folder) || fs.lstatSync(folder).isSymbolicLink()) return [];
  return fs.readdirSync(folder,{withFileTypes:true}).flatMap(e=>{
    const p = `${dir}/${e.name}`;
    if (e.name.startsWith('.') || e.isSymbolicLink()) return [];
    if (e.isDirectory()) return files(root,p);
    return e.isFile() && p.endsWith('.md') ? [p] : [];
  });
}
function links(file,body) {
  const out = new Set();
  for (const m of body.matchAll(/\]\(<?([^)>\n]+)>?\)/g)) {
    const href=m[1].split('#')[0];
    if (!href || /^(?:[a-z]+:|\/)/i.test(href)) continue;
    const p=path.posix.join(path.posix.dirname(file),href);
    if (!p.startsWith('..') && !privateLine.test(p)) out.add(p);
  }
  return [...out];
}
function describe(file,raw,stat) {
  const body=raw.replace(/^\uFEFF/,'');
  const text=safeText(body.replace(/<!--\s*knowledge:.*?-->/g,''));
  const title=(text.match(/^#\s+(.+)/m)?.[1] || text.match(/^name: (.+)/m)?.[1] || path.basename(file,'.md')).trim();
  const paragraph=text.replace(/^---[\s\S]*?\n---/,'').replace(/\[([^\]]+)\]\([^)]+\)/g,'$1').split('\n')
    .map(s=>s.replace(/[`*]/g,'').trim()).find(s=>s.length>=16 && !/^[#|<>{]/.test(s));
  const annotation=structuredClone(annotations[file]);
  const meta={...annotation,...JSON.parse(body.match(/<!--\s*knowledge:\s*(\{[^\n]+\})\s*-->/)?.[1] || '{}')};
  const type=file.endsWith('/SKILL.md') ? 'skill' : file.startsWith('skills/') ? 'reference' :
    file.startsWith('docs/case-templates/') ? 'template' : file.startsWith('docs/test-data/') && file.split('/').length>3 ? 'recipe' :
    /analysis\.md|code-assisted/.test(file) ? 'code' : /experience|lessons|selection-testing/.test(file) ? 'experience' :
    /testing|method|execution\.md/.test(file) ? 'method' : 'knowledge';
  const scope=classify(file,title);
  const refs=links(file,body);
  const evidence=meta.source && safeText(meta.source);
  // A sidecar must pin the entire document (including any inline metadata),
  // its location, inferred scope and every annotation except the pin itself.
  const normalized=body.replace(/\r\n/g,'\n');
  const {reviewHash,...fields}=annotation || meta;
  const reviewDigest=annotation ? hash(JSON.stringify([file,hash(normalized),scope,fields])) :
    hash(normalized.replace(/("reviewHash"\s*:\s*")[a-f0-9]{64}"/,'$1"'));
  const reviewChanged=Boolean((reviewHash || meta.reviewHash) && reviewHash!==reviewDigest);
  const confirmed=Boolean(evidence && meta.confirmed!==false && reviewHash && !reviewChanged);
  return {
    id:meta.id || file,path:file,title,type,...scope,
    media:meta.media ?? scope.media,lines:meta.lines ?? scope.lines,features:meta.features ?? scope.features,
    aliases:meta.aliases || [],exclude:meta.exclude || [],excludeMedia:meta.excludeMedia || [],objects:require('./scope').objectTags(meta.objects || []),
    source:evidence || file,confirmed,reviewChanged,verified:meta.verified,expires:meta.expires,invalid:meta.invalid,
    claim:meta.claim,summary:safeText(meta.summary || paragraph || title).slice(0,105),
    text:normalize(text),refs,tools:[...body.matchAll(/(?:--tool(?:-id)?\s+|npm run tool -- (?:run|describe)\s+|`(?=[a-z]+-[\w-]*(?:trigger|refresh|sync|upload|material)`))([a-z][\w-]+)/g)].map(m=>m[1]),
    sensitive:body.split('\n').some(s=>sensitive.test(s)),version:hash(JSON.stringify([file,raw,annotation,scope])),updated:stat.mtime.toISOString(),
  };
}
function tools(root) {
  const file='ops-tools/catalog.json';
  if (!fs.existsSync(path.join(root,file))) return [];
  const catalog=JSON.parse(fs.readFileSync(path.join(root,file),'utf8'));
  return Object.entries(catalog).map(([id,t])=>{
    const module=/control|pre-roi/.test(id)?'control':/material/.test(id)?'material':/account/.test(id)?'asset':'shared';
    const impl=`ops-tools/${t.module.replaceAll('.','/')}.py`;
    const target=path.join(root,impl);
    const exists=fs.existsSync(target);
    const info=classify(id,id);
    if (module==='control') info.features.push('datacontrol');
    return {...info,module,id:`tool:${id}`,title:id,type:'tool',path:file,source:t.guide,refs:[t.guide,impl],
      summary:`${id} · 调用条件见 ${t.guide}`,text:normalize(id+' '+t.module),
      version:hash(JSON.stringify(t)+(exists ? hash(fs.readFileSync(target)) : 'missing')),invalid:!exists};
  });
}
function local(root,issues) {
  const rows=[];
  const store=path.join(root,'.test-workbench','experience');
  if (fs.existsSync(store)) {
    const {published,warnings}=require('../experience').readPublished({store});
    issues.push(...warnings.map(w=>({kind:w.reason,id:w.id})));
    for (const e of published) {
      const text=safeText([e.trigger,e.action,...[e.exceptions].flat()].join('\n'));
      const scope=route(text+' '+JSON.stringify(e.scope));
      rows.push({type:'experience',id:`experience:${e.id}`,path:'docs/experience-workflow.md',title:e.category,
        summary:text.slice(0,105),text:normalize(text),scope:e.scope,module:scope.modules[0]||'shared',
        lines:e.scope.business_lines.map(x=>canonical(business,x)),media:e.scope.media?.length ? e.scope.media.map(x=>canonical(platforms,x)) : scope.media,features:scope.features,
        version:String(e.version),source:e.source_sha256,expires:e.expires_at,confirmed:e.status==='user-confirmed'});
    }
  }
  if (fs.existsSync(path.join(root,'output'))) {
    for (const row of require('./history').history(root)) rows.push({...row,type:'history',source:row.id,text:normalize(row.text)});
  }
  return rows;
}
function index({root,force=false}) {
  // A long-lived process can change annotations without touching the Markdown.
  const schema=hash(JSON.stringify([codeSchema,annotations]));
  const cache=path.join(cacheDir(root),'index.json');
  const prior=readCache(cache);
  const old=prior?.schema===schema ? prior.files : {};
  const names=['docs/business-knowledge','docs/test-data','docs/case-templates','skills'].flatMap(dir=>files(root,dir));
  for (const f of ['docs/runtime/code-assisted-testing.md','docs/runtime/drama-confirmed-rules.md','docs/runtime/business-like-test-data.md','docs/runtime/agent-data.md','docs/runtime/data-assertions.md']) {
    if (fs.existsSync(path.join(root,f))) names.push(f);
  }
  const next={}, issues=[];
  let changed=0;
  for (const name of names.sort()) {
    const file=path.join(root,name), stat=fs.statSync(file);
    const stamp=[stat.size,stat.mtimeMs,stat.ctimeMs,stat.ino].join(':');
    if (!force && old[name]?.stamp===stamp) next[name]=old[name];
    else {
      next[name]={stamp,row:describe(name,fs.readFileSync(file,'utf8'),stat)};
      changed++;
    }
  }
  const removed=Object.keys(old).filter(k=>!next[k]).length;
  if (changed || removed || prior?.schema!==schema) saveCache(cache,{schema,files:next});
  const rows=[...Object.values(next).map(x=>x.row),...tools(root),...local(root,issues)];
  const claims=new Map(), ids=new Set();
  for (const r of rows) {
    if (ids.has(r.id)) issues.push({kind:'duplicate-id',id:r.id});
    ids.add(r.id);
    if (r.invalid || (r.expires && !(Date.parse(r.expires)>Date.now()))) r.blocked=r.invalid?'invalidated':'expired';
    if (!r.blocked && !r.reviewChanged && r.claim?.key) {
      const key=JSON.stringify([r.module,r.claim.key,...['media','lines','features','objects','excludeMedia','exclude'].map(k=>[...new Set(r[k])].sort())]);
      if (!claims.has(key)) claims.set(key,[]);
      claims.get(key).push(r);
    }
  }
  for (const group of claims.values()) {
    if (new Set(group.map(r=>JSON.stringify(r.claim.value))).size>1) for (const r of group) r.blocked='conflict';
  }
  for (const r of rows) {
    r.status=r.blocked || (r.confirmed?'confirmed':r.claim || r.reviewChanged?'review-required':'reference');
    if (r.blocked) issues.push({kind:r.blocked,id:r.id});
  }
  return {rows,issues,changed,removed,schema,version:hash(JSON.stringify([schema,rows.map(r=>[r.id,r.path,r.version,r.blocked])]))};
}
function overview({rows}) {
  return Object.fromEntries(Object.keys(modules).map(module=>{
    const counts={};
    for (const r of rows) if (r.module===module && !r.blocked) counts[r.type]=(counts[r.type]||0)+1;
    return [module,counts];
  }));
}
function validate(root,db) {
  const issues=[...db.issues], seen=new Map();
  const incoming=new Set(db.rows.flatMap(r=>r.refs || []));
  const catalog=new Set(db.rows.filter(r=>r.type==='tool').map(r=>r.title));
  for (const r of db.rows) {
    const flag=(kind,ref)=>issues.push({kind,id:r.id,ref});
    if (r.sensitive) flag('sensitive');
    if (r.reviewChanged) flag('review-changed');
    if (!r.source || (r.source===r.path && !r.refs?.length && !/来源|依据|确认|审阅/.test(r.text))) flag('missing-source');
    if (r.type==='knowledge' && !incoming.has(r.path) && !r.path.endsWith('README.md')) flag('orphan');
    if (Date.parse(r.verified || r.updated)<Date.now()-365*86400000) flag('stale');
    for (const ref of r.refs || []) if (!fs.existsSync(path.join(root,ref))) flag('broken-reference',ref);
    for (const id of r.tools || []) if (!catalog.has(id)) flag('unknown-tool',id);
    if (r.text && !['history','experience'].includes(r.type)) {
      if (seen.has(r.text)) flag('duplicate',seen.get(r.text));
      seen.set(r.text,r.id);
    }
  }
  const counts=overview(db);
  for (const [id,types] of Object.entries(counts)) for (const type of ['skill','recipe','tool','template']) {
    if (!types[type]) issues.push({kind:`missing-${type}`,id});
  }
  const rules=db.rows.filter(r=>r.claim?.key);
  const statuses=Object.fromEntries(['confirmed','review-required','conflict','expired','invalidated'].map(status=>
    [status,rules.filter(r=>r.status===status).length]));
  return {version:db.version,entries:db.rows.length,overview:counts,
    rules:{total:rules.length,...statuses,withExpiry:rules.filter(r=>r.expires).length,
      review:rules.filter(r=>r.status==='review-required').map(r=>r.id)},issues};
}
module.exports={hash,cacheDir,saveCache,readCache,index,overview,validate};
