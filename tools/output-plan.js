'use strict';
const fs = require('node:fs');
const path = require('node:path');
const store = require('./output-store');
const {areas, legacy, categories, planItem, safe} = require('./output-layout');
const {classify} = require('./output-classify');
const {digest} = require('./output-snapshot');
const out = store.rel(store.OUTPUT);
const base = path.dirname(store.OUTPUT);
const modern = new Set(Object.values(categories));
const keyFor = name => 'LOCAL-'+digest(name).slice(0,16);
const section = new Map([...Object.entries(areas),...Object.entries(legacy)].map(([key,value])=>[value,key]));
const idFor = name => name.match(/^((?:TAPD-\d{19}|DING-[A-Za-z0-9-]+))_/i)?.[1];
function standalone(name) {
  const title = name.replace(/^(?:LOCAL-)?[A-Za-z0-9-]+_(?=\S)/,'').replace(/^LOCAL-/,'');
  let category = 'archive';
  if (/^(?:framework-|acceptance-\d+$|agent-guide$|skill-packages$|knowledge-guidance$|LOCAL-model-grader-connectivity$)/i.test(name)) category='internal';
  else if (/造数$|_数据库最终验收$|_ROI数据集成$/.test(name)) category='data';
  else if (/^LOCAL-ai-(?:knowledge|core-optimization)$/.test(name)) category='special';
  else if (/^(?:LOCAL-ai-article-review|targeting-reference-check)$/.test(name)) category='analysis';
  return {key:idFor(name)||keyFor(name),title,category};
}
function compile(tree, id, state) {
  const internal=store.rel(path.join(base,'.test-workbench','output-history',id));
  const registered=new Map(Object.values(state.requirements).map(i=>[i.directory,i]));
  const occupied=new Set(), entries=[], unresolved=[], groups=new Map(), items=[], roots=new Map();
  const now=Date.now();
  for(const d of tree.dirs) {
    if(!d.includes('/')&&!modern.has(d)) roots.set(d,{name:d,files:[],first:now});
    if(modern.has(d.split('/')[0])) occupied.add('output/'+d);
  }
  for(const f of tree.files) {
    const root=roots.get(f.path.split('/')[0]);
    if(!root)continue;
    root.files.push(f.path.slice(root.name.length+1));
    if(f.mtime>Date.UTC(2000,0,1)) root.first=Math.min(root.first,f.mtime);
  }
  const rootFiles=tree.files.filter(f=>!f.path.includes('/'));
  const noop=!roots.size&&!rootFiles.some(f=>f.path!=='index.html')&&!tree.links.length;
  const byKey=new Map();
  for(const root of roots.values()) {
    const old=registered.get(out+'/'+root.name);
    const input=old||standalone(root.name);
    const meta=old?classify(input,path.join(store.OUTPUT,root.name),root.files):{};
    root.item={...input,...meta};
    if(/AI问数.*评测/.test(root.item.title))root.item.title='AI问数评测';
    if(byKey.has(input.key)||(!old && state.requirements[input.key])) {
      root.item={...standalone(root.name),key:keyFor(root.name),category:'archive'};
    }
    byKey.set(root.item.key,root);
    if(root.item.category==='archive')unresolved.push({source:root.name,reason:'没有唯一、可核实的归属'});
  }
  // Cross-check old source packets and task IDs, never infer ownership from captions.
  const claims=new Map();
  for(const root of roots.values()) {
    const {item,files,name}=root;
    if(!/^TAPD-\d{19}$/.test(item.key))continue;
    for(const alias of item.aliases||[]) {
      if(!claims.has(alias)) claims.set(alias,[]);
      claims.get(alias).push(root);
    }
  }
  for(const root of roots.values()) {
    const {item,files,name}=root;
    if(!/^(DING|LOCAL)-/.test(item.key)||item.category==='internal')continue;
    const ids=new Map();
    for(const file of files) {
      const check=file.match(/(?:^|\/)task-TEST-TAPD-(\d{19})(?:-R\d+)?\/task.yaml$/i);
      if(check) ids.set('TAPD-'+check[1],file);
      if(!/\/history\/sources\/[^/]+\.json$/i.test(file)) continue;
      const target=path.join(store.OUTPUT,name,file);
      if(fs.statSync(target).size>16*1024*1024)continue;
      let data;try{data=JSON.parse(fs.readFileSync(target,'utf8'));}catch{continue;}
      const exact=store.identity(String(data?.metadata?.requirement_id||''));
      if(exact?.startsWith('TAPD-'))ids.set(exact,file);
      const packet=file.match(/\/tapd-(\d{19})\.json$/i);
      if(packet && files.includes(file.replace('/sources/','/generated/')))ids.set('TAPD-'+packet[1],file);
    }
    if(ids.size===1) {
      const [key]=ids.keys(),owner=byKey.get(key);
      if(owner && !claims.has(item.key)) {
        claims.set(item.key,[owner]);owner.item.proof ||= name+'/'+ids.get(key);
        (owner.item.aliases ||= []).push(item.key);
      }
    }
  }
  for(const [alias,owners] of claims) {
    if(owners.length!==1){
      unresolved.push({source:alias,reason:'多个需求关联同一来源，保持独立'});
      for(const owner of owners)owner.item.aliases=owner.item.aliases.filter(x=>x!==alias);
    } else if(byKey.has(alias))byKey.get(alias).parent=owners[0];
  }
  for(const root of roots.values()) {
    const primary=root.parent||root;
    if(!groups.has(primary))groups.set(primary,[primary]);
    if(root.parent)groups.get(primary).push(root);
  }
  const records=structuredClone(state);records.version=2;records.internal ||= {};
  for(const [directory,old] of registered) {
    if(!directory.startsWith(out+'/')||modern.has(directory.slice(out.length+1).split('/')[0]))continue;
    delete records.requirements[old.key];
    if(roots.has(directory.slice(out.length+1)))continue;
    const owner=registered.get(old.url);
    if(owner && byKey.has(owner.key)) (byKey.get(owner.key).item.aliases ||= []).push(old.key);
    else {unresolved.push({source:directory,reason:'原注册目录不存在',record:old});(records.missing ||= {})[old.key]=old;}
  }
  const routes=new Map();
  function route(from,to){routes.set(from,to);if(out+'/'+from!==to)entries.push({from:out+'/'+from,to});}
  for(const [primary,members] of groups) {
    const first=Math.min(...members.map(r=>r.first));
    const item=planItem({...primary.item,createdAt:primary.item.createdAt||first},occupied);
    occupied.add(item.directory);
    item.directory=item.category==='internal'?internal+'/自测/'+path.posix.basename(item.directory):out+item.directory.slice(6);
    item.sources=members.map(r=>({key:r.item.key,url:r.item.url||null,directory:out+'/'+r.name,title:r.item.title,proof:r.item.proof}));
    item.sourceUrls=[...new Set([...item.sourceUrls,...item.sources.map(r=>r.url).filter(u=>/^https?:/.test(u))])];
    items.push(item);
    (item.category==='internal'?records.internal:records.requirements)[item.key]=item;
    const taken=new Set();
    for(const [index,root] of members.entries()) {
      const source=root.name,dir=item.directory;
      route(source,dir);
      const children=new Set([...root.files,...tree.dirs.filter(d=>d.startsWith(source+'/')).map(d=>d.slice(source.length+1))].map(f=>f.split('/')[0]));
      for(const child of children) {
        const key=section.get(child);
        let dest=key?areas[key]:child==='05-reports'?areas.reports+'/历史报告':/^04-/.test(child)?areas.runs+'/'+child:
          child==='index.html'?areas.reports+'/历史入口.html':child==='README.md'?areas.docs+'/README.md':areas.analysis+'/历史材料/'+child;
        if(taken.has(dest.toLowerCase())) {
          const prefix=key?areas[key]:areas.analysis;
          dest=prefix+'/关联来源-'+(index+1)+'/'+(key?'资料':child);
        }
        taken.add(dest.toLowerCase());route(source+'/'+child,dir+'/'+dest);
      }
    }
    if(members.length>1) {
      // Keep numbered versions and rounds discoverable; reserve every old ID in the mapping.
      for(const part of ['01-requirement','03-cases','04-runs','02-analysis/workflows']) {
        const [area,sub]=part.split('/');
        const target=item.directory+'/'+areas[section.get(area)]+(sub?'/'+sub:'');
        const seen=new Set();let max=0;
        for(const member of members) {
          const from=member.name+'/'+part+'/';
          for(const d of tree.dirs.filter(d=>d.startsWith(from)&&!d.slice(from.length).includes('/'))) {
            let last=d.slice(from.length);
            if(!/^(?:v?\d+|\d{8}_\d{6}_\d+)$/.test(last))continue;
            if(seen.has(last)) {
              const stem=last.replace(/\d+$/,'');
              do {last=stem+String(++max).padStart(3,'0');}while(seen.has(last));
            }
            max=Math.max(max,Number(last.match(/\d+$/)[0]));seen.add(last);route(d,target+'/'+last);
          }
        }
      }
    }
  }
  for(const f of rootFiles) {
    const name=f.path;
    if(noop)continue;
    if(/\.(?:c?js|py|ps1|log|txt)$|^failure-dom-temp\.html$/i.test(name))route(name,internal+'/调试/'+name);
    else {
      const dest=out+'/'+categories.archive+'/历史散件/'+name;
      if(name==='index.html')routes.set(name,dest);else route(name,dest);
      unresolved.push({source:name,reason:'根目录独立材料，保留原名'});
    }
  }
  for(const link of tree.links)unresolved.push({source:link.path,reason:'外部链接不跟随，原链接保留在原树'});
  const map=mapper(routes),used=new Set();let longPaths=0;
  for(const f of tree.files){
    let target=map(f.path);
    if(!noop && path.resolve(store.ROOT,target).length>=250 && path.posix.basename(target).length>80){
      const ext=path.posix.extname(target),stem=path.posix.basename(target,ext);
      target=path.posix.join(path.posix.dirname(target),safe(stem,48)+'_'+digest(stem).slice(0,10)+ext);
      route(f.path,target);
    }
    const fold=target.normalize('NFC').toLowerCase();
    if(used.has(fold))throw Error('OUTPUT_COLLISION: '+target);
    if(path.resolve(store.ROOT,target).length>=260)longPaths++;
    used.add(fold);
  }
  for(const kind of ['tasks','runs'])for(const [key,value] of Object.entries(records[kind])) {
    if(value.startsWith(out+'/'))records[kind][key]=map(value.slice(out.length+1));
  }
  records.moves.push(...entries);
  for(const row of unresolved)if(routes.has(row.source))row.destination=map(row.source);
  return {id,noop,internal,items,entries,routes:[...routes],records,unresolved,stats:{files:tree.files.length,bytes:tree.files.reduce((n,f)=>n+f.size,0),links:tree.links.length,items:items.length,merged:roots.size-items.length,unresolved:unresolved.length,longPaths}};
}
function mapper(routes){
  return name=>{
    let key=name;
    while(key!=='.'){
      if(routes.has(key))return routes.get(key)+name.slice(key.length);
      key=path.posix.dirname(key);
    }
    return out+'/'+name;
  };
}
module.exports={compile,mapper};
