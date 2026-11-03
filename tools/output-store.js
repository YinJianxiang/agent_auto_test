'use strict';
// Physical artifact locations. Historical documents remain byte-for-byte intact.
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');
const ROOT = path.resolve(__dirname, '..'), OUTPUT = path.join(ROOT, 'output');
const registryFile = path.join(ROOT, '.test-workbench', 'local', 'output-registry.json');
let cached, stamp, originState, originMoves;
function registry() {
  const next = fs.existsSync(registryFile) ? fs.statSync(registryFile).mtimeMs : 0;
  if (!cached || stamp !== next) { cached = next ? JSON.parse(fs.readFileSync(registryFile,'utf8')) : {version:1, requirements:{}, moves:[], tasks:{}, runs:{}}; stamp=next; }
  return cached;
}
function save(value) {
  fs.mkdirSync(path.dirname(registryFile),{recursive:true});
  require('./atomic-write').atomicWrite(registryFile,JSON.stringify(value,null,2)+'\n'); cached=undefined;
}
function update(action) {
  fs.mkdirSync(path.dirname(registryFile),{recursive:true});const lock=registryFile+'.lock';let fd;
  for(let n=0;;n++){try{fd=fs.openSync(lock,'wx');break;}catch(e){if(e.code!=='EEXIST'||n===100)throw Error('OUTPUT_STORE_BUSY');Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,20);}}
  try {cached=undefined;const state=registry(),result=action(state);save(state);return result;}finally{fs.closeSync(fd);fs.unlinkSync(lock);}
}
const rel = file => path.relative(ROOT,file).split(path.sep).join('/');
function inside(file) { const r=path.relative(ROOT,path.resolve(file)); if(r.startsWith('..') || path.isAbsolute(r)) throw Error('OUTPUT_PATH_OUTSIDE_PROJECT'); return path.resolve(file); }
function resolve(file) {
  const absolute=path.resolve(file), reference=rel(absolute);
  const indexed=reference.match(/^\.test-workbench\/(tasks|runs)\/([^/]+)\/(task\.yaml|run\.yaml)$/);
  if(indexed && registry()[indexed[1]][indexed[2]]) return inside(path.join(ROOT,registry()[indexed[1]][indexed[2]]));
  const move=registry().moves.filter(m=>reference===m.from || reference.startsWith(m.from+'/')).sort((a,b)=>b.from.length-a.from.length)[0];
  return move ? inside(path.join(ROOT,move.to,reference.slice(move.from.length))) : absolute;
}
function safe(value) { return String(value || '未命名').replace(/[<>:"/\\|?*\x00-\x1f]/g,'_').replace(/[. ]+$/,'').slice(0,65); }
function identity(url) {
  const text=String(url || '');
  const tapd=text.match(/(?:stor(?:y|ies)\/(?:view|detail)\/|story_id[=/]|story_|stories\/)(\d+)/i);
  if(tapd) return 'TAPD-'+tapd[1];
  const ding=text.match(/alidocs\.dingtalk\.com\/(?:i\/)?nodes\/([A-Za-z0-9]+)/i);
  if(ding) return 'DING-'+safe(ding[1]);
  return null;
}
function requirement({url,title,key}={}) {
  const state=registry(); key=key || identity(url);
  if(!key) key='LOCAL-'+crypto.createHash('sha256').update(String(url || title || '未归属')).digest('hex').slice(0,10);
  if(!state.requirements[key]) {
    update(latest=>{latest.requirements[key] ||= {key,title:title || key,url:url || null,directory:rel(path.join(OUTPUT,safe(key)+'_'+safe(title || key)))};});
  }
  const item=registry().requirements[key];
  fs.mkdirSync(path.join(ROOT,item.directory),{recursive:true}); return {...item,dir:path.join(ROOT,item.directory)};
}
function owner(file) {
  const absolute=resolve(file);
  return Object.values(registry().requirements).find(item=>absolute===path.join(ROOT,item.directory) || absolute.startsWith(path.join(ROOT,item.directory)+path.sep));
}
function originalDirectory(dir) {
  const reference=rel(path.resolve(dir));
  const state=registry();
  if(originState!==state) {originState=state;originMoves=state.moves.map(m=>{
    const target=path.join(ROOT,m.to),isDir=fs.existsSync(target)&&fs.statSync(target).isDirectory();
    return {from:isDir?m.from:path.posix.dirname(m.from),to:isDir?m.to:path.posix.dirname(m.to)};
  });}
  const candidates=originMoves.filter(m=>reference===m.to||reference.startsWith(m.to+'/')).sort((a,b)=>b.to.length-a.to.length);
  const move=candidates[0];return move?path.join(ROOT,move.from,reference.slice(move.to.length)):dir;
}
function taskFile(id) { return registry().tasks[id] ? path.join(ROOT,registry().tasks[id]) : resolve(path.join(ROOT,'.test-workbench','tasks',id,'task.yaml')); }
function runFile(id) { return registry().runs[id] ? path.join(ROOT,registry().runs[id]) : resolve(path.join(ROOT,'.test-workbench','runs',id,'run.yaml')); }
function register(kind,id,file) {update(state=>{state[kind][id]=rel(file);});}
function allocate(base,prefix='') {
  fs.mkdirSync(base,{recursive:true});
  for(let n=1;;n++) {const dir=path.join(base,prefix+String(n).padStart(3,'0'));try{fs.mkdirSync(dir);return dir;}catch(e){if(e.code!=='EEXIST')throw e;}}
}
function taskDirectory(task) {
  if(internalSource(task.case_source.ref)) return path.join(ROOT,'.test-workbench','tasks',safe(task.test_task_id));
  const parent=owner(path.resolve(ROOT,task.case_source.ref));
  const item=parent ? {...parent,dir:path.join(ROOT,parent.directory)} : requirement({title:task.title,key:task.requirement_id});
  return path.join(item.dir,'02-analysis','tasks',safe(task.test_task_id));
}
function runDirectory(task,id,date=new Date()) {
  if(internalSource(task.case_source.ref)) return path.join(ROOT,'.test-workbench','runs',safe(id));
  const parent=owner(taskFile(task.test_task_id)) || owner(path.resolve(ROOT,task.case_source.ref));
  const item=parent ? {...parent,dir:path.join(ROOT,parent.directory)} : requirement({title:task.title});
  const timestamp=new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hour12:false}).format(date).replace(/[-:]/g,'').replace(' ','_');
  let count=1,dir;
  do {dir=path.join(item.dir,'04-runs',timestamp+'_'+String(count++).padStart(3,'0'));} while(fs.existsSync(dir));
  return dir;
}
function reserveRunDirectory(task,id) {
  if(internalSource(task.case_source.ref)) {const dir=runDirectory(task,id);fs.mkdirSync(dir,{recursive:true});return dir;}
  for(;;) {
    const dir=runDirectory(task,id);fs.mkdirSync(path.dirname(dir),{recursive:true});
    try{fs.mkdirSync(dir);return dir;}catch(e){if(e.code!=='EEXIST')throw e;}
  }
}
function internalSource(ref) {return /(?:^|[\\/])(?:test|tests|test-[^\\/]*|navigation-guard|[^\\/]*-tests|[^\\/]*-smoke)(?:[\\/]|$)/i.test(ref);}
let revisionIndex;
function archivedSource(revision) {
  if(!revisionIndex) {
    const file=path.join(ROOT,'.test-workbench/local/output-migration/plan.json');
    revisionIndex={};
    if(fs.existsSync(file))for(const e of JSON.parse(fs.readFileSync(file,'utf8')).entries)for(const f of e.files) {
      const target=f.path?path.join(ROOT,e.to,f.path):path.join(ROOT,e.to);
      if(/\.(json|md|yaml|yml)$/.test(target)) (revisionIndex[f.sha256] ||= []).push(target);
    }
  }
  return (revisionIndex[String(revision).replace(/^sha256:/,'')] || []).find(f=>fs.existsSync(f));
}
module.exports={ROOT,OUTPUT,registryFile,registry,save,rel,inside,resolve,safe,identity,requirement,owner,taskFile,runFile,register,taskDirectory,runDirectory,reserveRunDirectory,internalSource,originalDirectory,allocate,archivedSource};
