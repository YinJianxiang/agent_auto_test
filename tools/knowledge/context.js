'use strict';

const fs = require('node:fs');
const path = require('node:path');
const {index,hash,cacheDir,readCache,saveCache} = require('./index');
const {route,normalize,modules,platforms,business,features,canonical,objectTags,actionTags} = require('./scope');
const retrievalRevision=hash(fs.readFileSync(__filename));
const stages = {
  analysis:['knowledge','reference','code'], design:['knowledge','template','experience','history','method','recipe'],
  preparation:['recipe','tool','reference','experience'], page:['reference','experience','method','template'],
  execution:['reference','method','tool','experience'], diagnosis:['experience','reference','code','tool'],
};
function phase(stage) {
  if (stages[stage]) return stage;
  if (/generate|coverage|case_design/.test(stage)) return 'design';
  if (/data|prepar/.test(stage)) return 'preparation';
  if (/bind|observ/.test(stage)) return 'page';
  if (/run|task|preflight|execut/.test(stage)) return 'execution';
  if (/diagnos|fail|feedback|closeout/.test(stage)) return 'diagnosis';
  return 'analysis';
}
const overlaps=(a,b)=>a?.some(v=>b?.includes(v));
function scopeFor(o) {
  const scope=route(o.query || '');
  for (const [key,value,dict] of [['modules',o.module,modules],['media',o.media,platforms],['lines',o.line || o['business-line'],business],['features',o.feature,features]]) {
    if (value) scope[key]=String(value).split(',').map(x=>canonical(dict,x.trim()));
  }
  return scope;
}
// Preliminary retrieval has no authority to attach a platform to a module.
function targets(o,s) {
  if (s.modules.length!==1 || (s.media.length>1 && s.lines.length>1)) return [];
  return s.media.map(media=>({module:s.modules[0],media,scope:{...s,media:[media]}}));
}
function exclusion(r,s,q) {
  if (r.exclude?.some(a=>q.includes(normalize(a)))) return 'excluded';
  if (s.media.length && s.media.every(m=>r.excludeMedia?.includes(m))) return 'excluded-media';
  for (const k of ['media','lines']) if (s[k].length && r[k]?.length && !overlaps(s[k],r[k])) return k;
  if (s.objects?.length && r.objects?.length && !overlaps(s.objects,r.objects)) return 'objects';
  if (r.module==='control') {
    const auto=s.features.includes('automatic');
    if (r.features?.includes('automatic') && !auto) return 'automatic-only';
    if (auto && r.features?.includes('datacontrol') && !s.features.includes('datacontrol')) return 'datacontrol-only';
    if (r.features?.includes('preRoi') && !s.features.includes('preRoi')) return 'pre-roi-only';
    if (auto && ['experience','history'].includes(r.type) && !r.features?.includes('automatic')) return 'other-chain';
  }
  if (r.type==='recipe' && r.module!=='control' && r.features?.length && s.features.length && !overlaps(r.features,s.features)) return 'other-feature';
}
function grams(q) {
  const terms=new Set();
  for (const m of q.matchAll(/[a-z][a-z0-9]+|[\p{Script=Han}]{2,}/gu)) {
    if (/^[a-z]/.test(m[0])) terms.add(m[0]);
    else for (let i=1;i<m[0].length;i++) terms.add(m[0].slice(i-1,i+1));
  }
  return [...terms];
}
function rank(db,o,s,pairs) {
  const q=normalize(o.query), terms=grams(q), preferred=stages[phase(o.stage)];
  const candidates=[],warnings=[],excluded=new Set();
  for (const r of db.rows) {
    // Legacy selector implementation notes should not occupy the code slot for unrelated batch questions.
    if (o.stage==='analysis' && !o.type && r.module==='batch-creation' && r.type==='code' &&
        r.features?.includes('selection') && !s.features.includes('selection') && !/素材|stdauto/.test(q)) continue;
    if ((s.modules.length>1 || s.lines.length>1) && s.media.length>1 && r.media?.length) continue;
    if (s.modules.length && !s.modules.includes(r.module) && !(r.type==='code' && r.module==='shared' && o.stage==='code')) continue;
    if (o.type && r.type!==o.type) continue;
    if (o.feature && !overlaps(s.features,r.features)) continue;
    if (r.type==='skill' && !modules[r.module]) continue;
    const reason=[];
    const title=normalize([r.title,...r.aliases||[],...r.objects||[]].join(' '));
    const exact=q.length>=2 && (r.text.includes(q)||title.includes(q));
    const titleHits=terms.filter(t=>title.includes(t));
    const bodyHits=terms.filter(t=>r.text.includes(t));
    const alias=r.aliases?.find(a=>q.includes(normalize(a)));
    if (!s.modules.length && !exact && !alias && (bodyHits.length<2 || bodyHits.length<terms.length*.6) && !o.media && !o.feature && !o.line && !o['business-line']) continue;
    const scopes=pairs.filter(x=>x.module===r.module).map(x=>x.scope);
    const reasons=(scopes.length?scopes:[s]).map(scope=>exclusion(r,scope,q));
    const why=reasons.every(Boolean) && reasons[0];
    if (why) { excluded.add(why); continue; }
    if (r.blocked) {warnings.push(`${r.blocked}: ${r.id}`); continue;}
    if (r.reviewChanged) warnings.push(`需重新审阅：${r.id}`);
    if (s.modules.includes(r.module)) reason.push(r.module);
    let score=(exact?15:0)+titleHits.length*4+Math.min(bodyHits.length,10)+(alias?12:0);
    if (alias) reason.push(alias);
    for (const k of ['media','lines','features']) {
      const hit=s[k].filter(a=>r[k]?.includes(a));
      score+=hit.length*10;
      reason.push(...hit);
    }
    if (r.confirmed) score+=5;
    if (r.media?.length && !s.media.length) score-=4;
    if (preferred.includes(r.type)) score+=6;
    if (/README.md$/.test(r.path) && !r.media?.length) score-=3;
    if (o.stage==='code' && r.type==='code') score+=12;
    reason.push(...(titleHits.length?titleHits:bodyHits).filter(t=>t.length<=24).slice(0,3));
    candidates.push({r,score,reason});
  }
  const sort=()=>candidates.sort((a,b)=>b.score-a.score || a.r.id.localeCompare(b.r.id));
  sort();
  const anchors=candidates.filter(x=>x.r.type!=='skill').slice(0,3);
  for (const c of candidates) {
    if (anchors.some(({r})=>r.refs?.includes(c.r.path)||c.r.refs?.includes(r.path))) {
      c.score+=3;
      c.reason.push('关联引用');
    }
  }
  sort();
  if (excluded.size) warnings.push(`已排除不适用范围：${[...excluded].join('/')}`);
  return {candidates,warnings};
}
function select(list,scope,o,coverage) {
  const selected=new Set();
  const preferred=stages[phase(o.stage)];
  const add=x=>{if (x) selected.add(x);};
  for (const {hit} of coverage) add(hit);
  for (const key of scope.modules) {
    const rows=list.filter(x=>x.r.module===key);
    add(rows.find(x=>x.r.type==='knowledge'));
  }
  if (scope.media.length>1) {
    // Prefer a shared method over filling the missing platform's slots with the other platform.
    for (const key of scope.modules) add(list.find(x=>x.r.module===key && !x.r.media?.length && preferred.includes(x.r.type)));
  }
  for (const key of scope.modules) add(list.find(x=>x.r.module===key && (!o.stage || preferred.includes(x.r.type) || x.r.type==='knowledge')));
  const types=o.stage==='code'?['code',...preferred]:o.stage?preferred:['knowledge','recipe','tool','experience','reference','template','history'];
  for (const t of types) add(list.find(x=>x.r.type===t));
  for (const c of list) if (!o.stage || preferred.includes(c.r.type)) add(c);
  const max=Number(o.limit || (o.stage?6:10));
  if (!Number.isInteger(max) || max<1 || max>50) throw Error('limit: 1..50');
  const ordered=[...selected];
  if (scope.media.length>1) {
    const buckets=new Map();
    for (const x of ordered) {
      const key=x.r.media?.join(',') || 'shared';
      if (!buckets.has(key)) buckets.set(key,[]);
      buckets.get(key).push(x);
    }
    ordered.length=0;
    const cap=coverage.some(c=>!c.hit)?Math.ceil(max/scope.media.length):max;
    for (let i=0;i<max;i++) for (const [key,rows] of buckets) {
      if (rows[i] && (key==='shared'||i<cap)) ordered.push(rows[i]);
    }
  }
  return ordered.slice(0,max).sort((a,b)=>b.score-a.score);
}
function retrieve(db,o,scope) {
  const pairs=targets(o,scope);
  const {candidates,warnings}=rank(db,o,scope,pairs);
  const skills=[],gaps=[];
  for (const m of scope.modules) {
    const r=db.rows.find(x=>x.module===m && x.type==='skill' && !x.blocked);
    const reason=modules[m]?.find(a=>normalize(o.query).includes(normalize(a))) || m;
    if (r) skills.push({name:`${m}-testing`,path:r.path,reason,version:r.version});
    else gaps.push(`无业务 Skill：${m}`);
    if (phase(o.stage)==='preparation' && !candidates.some(x=>x.r.module===m && x.r.type==='recipe')) gaps.push(`${m}：未匹配专用配方`);
  }
  if (!scope.modules.length) gaps.push('未识别业务场景，按原需求核对范围');
  if (scope.modules.includes('control') && normalize(o.query).includes('素材管控')) gaps.push('素材管控：需核实该媒体的对象、动作和验收依据，不能套用广告组或素材审核');
  if (scope.media.length>1) warnings.push(scope.modules.length>1?'模块与媒体关联未解析，仅列通用候选；按原文补充场景':'多媒体命中，按各项 media 分开审阅，禁止混用');
  const list=candidates.filter(x=>x.r.type!=='skill');
  const q=normalize(o.query);
  const coverage=pairs.map(({module,media,scope:local})=>({module,media,hit:list.find(({r})=>
    r.module===module && r.type===(o.type||'knowledge') && r.media?.includes(media) && !exclusion(r,local,q))}));
  const selected=select(list,scope,o,coverage);
  for (const {module,media,hit} of coverage) {
    const label=`${module}/${platforms[media]?.[0]||media}`;
    if (!hit) gaps.push(`${label}：当前范围无适用${o.type||'专属规则'}，勿套用其他媒体；可据原文或页面补查`);
    else if (!selected.includes(hit)) warnings.push(`${label}：有专属资料，受 limit 限制未展示`);
  }
  const items=selected.map(({r,reason})=>{
    const {id,title,path,type,module,summary,source,version,media,lines}=r;
    const base={id,path,type,summary,version,reason:reason.join(' · '),media,lines,status:r.status};
    if (source!==path) base.source=source;
    if (r.scope) base.scope=r.scope;
    if (r.excludeMedia?.length) base.excludeMedia=r.excludeMedia;
    return o.stage?base:{...base,title,module,source,features:r.features,objects:r.objects,updated:r.updated,
      related:list.filter(x=>x.r!==r && (r.refs?.includes(x.r.path)||x.r.refs?.includes(r.path))).slice(0,6).map(x=>x.r.id)};
  });
  if (!items.length) gaps.push('无适用条目');
  const issues=db.issues.filter(x=>!db.rows.some(r=>r.id===x.id));
  if (issues.length) warnings.push(`本地来源待复核 ${issues.length} 项，见 validate`);
  return {skills,items,gaps,warnings,stage:o.stage,scope};
}
function cached(db,root,o,scope) {
  const key=hash(JSON.stringify([scope,o.query,o.stage,o.feature,o.type,o.limit,Boolean(o.structured)]));
  const file=path.join(cacheDir(root),'packs',key+'.json');
  // Re-rank when candidates can enter or leave this scope, not just on edits to prior hits.
  const dependencies=hash(JSON.stringify([db.schema,retrievalRevision,db.issues,
    db.rows.filter(r=>!scope.modules.length || scope.modules.includes(r.module) || r.module==='shared' && o.stage==='code')
      .map(r=>[r.id,r.path,r.version,r.status,r.type==='history' || r.scope ? r : null])]));
  if (o.stage) {
    const cached=readCache(file);
    if (cached?.dependencies===dependencies) return cached.pack;
  }
  const result=retrieve(db,o,scope);
  const pack={...result,mode:o.structured?'structured':'candidate',version:hash(JSON.stringify(result))};
  if (o.stage) saveCache(file,{dependencies,pack});
  return pack;
}
function context(o) {
  const root=o.root || path.resolve(__dirname,'../..');
  const db=index({root});
  if (!o.business_context) return cached(db,root,o,scopeFor(o));
  const businessContext=require('./scenarios').validate(o.business_context);
  const limit=Number(o.limit??(o.stage?6:10));
  if (!Number.isInteger(limit)||limit<1||limit>50) throw Error('limit: 1..50');
  const skills=new Map(), items=new Map(), gaps=new Set(), warnings=new Set();
  const queues=businessContext.scenarios.map(s=>{
    if (!s.module) { gaps.add(`${s.id}：模块未知，可按原文补查`); return []; }
    const scope={modules:[s.module],media:s.media?[s.media]:[],lines:s.business_line||[],features:s.features||[],objects:objectTags(s.objects||[])};
    const query=[s.module,...scope.features,...scope.objects,...actionTags(s.actions||[]),o.query].filter(Boolean).join(' ');
    const pack=cached(db,root,{query,structured:true,stage:o.stage,type:o.type,limit},scope);
    for(const skill of pack.skills) skills.set(skill.name,skill);
    for(const w of pack.warnings) if (!w.startsWith('已排除')) warnings.add(w);
    for(const g of pack.gaps) if(g!=='无适用条目') gaps.add(`${s.id}：${g}`);
    if(!db.rows.some(r=>r.module===s.module && !r.blocked)) gaps.add(`${s.id}：知识库无该模块`);
    else if(!pack.items.length) gaps.add(`${s.id}：当前条件未命中`);
    return pack.items.map(item=>({item,id:s.id}));
  });
  // One shared budget. Never duplicate a common source for every scenario.
  for(let i=0;i<limit;i++) for(const queue of queues) {
    if (!queue[i]) continue;
    const {item,id}=queue[i];
    if(!items.has(item.id) && items.size<limit) items.set(item.id,{...item,scenarios:[]});
    if(items.has(item.id)) items.get(item.id).scenarios.push(id);
    else if(!i) warnings.add(`${id}：受 limit 限制未展示`);
  }
  const result={mode:'structured',stage:o.stage,business_context:businessContext,skills:[...skills.values()],items:[...items.values()],gaps:[...gaps],warnings:[...warnings]};
  return {...result,version:hash(JSON.stringify(result))};
}
function forWorkflow(workflow,stage,{root=path.resolve(__dirname,'../..'),business_context,limit,query,type}={}, verified) {
  if (!business_context && workflow.artifacts?.rules && !verified) {
    const ref=workflow.artifacts.rules;
    const bytes=fs.readFileSync(require('../output-store').resolve(path.resolve(root,ref.file)));
    if(hash(bytes)!==ref.sha256) throw Error('RULES_CHANGED');
    const catalog=require('../common').parseDocument(ref.file,bytes.toString('utf8'));
    business_context=require('./scenarios').resolve(catalog,workflow.context_updates);
  }
  if (business_context && (business_context.scenarios.length || workflow.context_updates?.length || verified)) return context({root,stage,business_context,limit,query,type});
  const parts=[workflow.title,workflow.goal];
  const ev=workflow.artifacts?.evidence;
  if (ev?.file && ev.sha256) {
    const file=require('../output-store').resolve(path.resolve(root,ev.file));
    let packet;
    if (verified && verified.file===file && verified.sha256===ev.sha256) packet=verified.value;
    else {
      const bytes=fs.readFileSync(file);
      if (hash(bytes)!==ev.sha256.replace(/^sha256:/,'')) throw Error('knowledge: evidence digest mismatch');
      packet=JSON.parse(bytes.toString().replace(/^\uFEFF/,''));
    }
    for (const doc of packet.requirement_documents || []) {
      parts.push(doc.title);
      parts.push(String(doc.content || ''));
    }
  }
  return context({root,query:query||parts.filter(Boolean).join('\n'),stage:stage||'analysis',limit,type});
}
module.exports={context,forWorkflow};
