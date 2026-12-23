'use strict';
// Physical artifact locations. Historical documents remain byte-for-byte intact.
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');
const {atomicWrite} = require('./atomic-write');
const layout = require('./output-layout');
const {categories,areas,legacy,planItem,identity,safe} = layout;
function internalSource(ref) {
  // Detect self-tests relative to the logical project, not the sandbox's parent folder name.
  if (typeof ref!=='string') return false;
  const source=absolute(ref);
  return layout.internalSource(within(storage,source) ? path.relative(storage,source) : ref);
}
const ROOT = path.resolve(__dirname,'..');
// Even with node --test --test-isolation=none the business registry must never be a test fixture.
const testing = process.execArgv.includes('--test') || !!process.env.NODE_TEST_CONTEXT;
const storage = testing ? path.join(ROOT,'.test-workbench','output-store-tests',crypto.randomUUID()) : ROOT;
const OUTPUT = path.join(storage,'output'), internal = path.join(storage,'.test-workbench','output-internal');
const registryFile = path.join(storage,'.test-workbench','local','output-registry.json');
const rel = file => path.relative(ROOT,file).split(path.sep).join('/');
const absolute = name => path.resolve(ROOT,name);
function within(base,file) {
  const ref=path.relative(base,file);
  return ref!=='..' && !ref.startsWith('..'+path.sep) && !path.isAbsolute(ref);
}
function inside(file) {
  const result=path.resolve(file);
  if (!within(ROOT,result)) throw Error('OUTPUT_PATH_OUTSIDE_PROJECT');
  return result;
}
let cached,stamp;
function registry() {
  const stat=fs.statSync(registryFile,{throwIfNoEntry:false});
  const next=stat && `${stat.ino}:${stat.mtimeMs}:${stat.size}`;
  if (!cached || stamp!==next) {
    cached={version:1,requirements:{},moves:[],tasks:{},runs:{},...(stat ? JSON.parse(fs.readFileSync(registryFile,'utf8')) : {})};
    stamp=next;
  }
  return cached;
}
function save(value) {
  atomicWrite(registryFile,JSON.stringify(value,null,2)+'\n');
  cached=undefined;
}
function update(action, onFailure) {
  fs.mkdirSync(path.dirname(registryFile),{recursive:true});
  const lock=registryFile+'.lock';let fd;
  for(let n=0;;n++) {
    try {fd=fs.openSync(lock,'wx');break;}
    catch(e) {if(e.code!=='EEXIST'||n===100) throw Error('OUTPUT_STORE_BUSY');Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,20);}
  }
  try {cached=undefined;const state=registry(),result=action(state);save(state);return result;}
  catch(error) {onFailure?.();throw error;}
  finally {cached=undefined;fs.closeSync(fd);fs.unlinkSync(lock);}
}
const slash = v => v.replace(/\\/g,'/').replace(/\/$/,'');
const prefix = (value,base) => value===base || value.startsWith(base+'/');
// Explicit moves outrank implicit old-folder aliases. Never match a partial path component.
function longest(reference,moves) {
  let best;
  for (const move of moves) {
    const from=slash(move.from);
    if ((!best || from.length>best.from.length) && prefix(reference,from)) best={from,to:slash(move.to)};
  }
  return best;
}
function mapped(reference,moves,indexed) {
  const seen=new Set();
  for (;;) {
    if (seen.has(reference) || seen.size>moves.length+2) throw Error('OUTPUT_MOVE_CYCLE');
    seen.add(reference);
    const match=indexed && reference.match(/^\.test-workbench\/(tasks|runs)\/([^/]+)\/(task\.yaml|run\.yaml)$/);
    const index=match && indexed[match[1]];
    const file=index && Object.hasOwn(index,match[2]) && index[match[2]];
    const move=longest(reference,moves);
    const next=file && slash(file)!==reference ? slash(file) : move && move.to+reference.slice(move.from.length);
    if (!next || next===reference) return reference;
    reference=rel(inside(absolute(next)));
  }
}
const oldAreas=Object.entries(legacy);
function resolve(file) {
  const source=absolute(file);
  if (!within(ROOT,source)) return source;
  const state=registry();
  const reference=mapped(rel(source),state.moves,state);
  const target=absolute(reference);
  if (fs.existsSync(target)) return target;
  // A root-only migration can also change the five old physical subdirectory names.
  const item=Object.values(state.requirements).find(i=>prefix(reference,i.directory));
  if (item) {
    const tail=reference.slice(item.directory.length+1);
    for (const [kind,old] of oldAreas) if(prefix(tail,old)) {
      const modern=path.join(absolute(item.directory),areas[kind],tail.slice(old.length));
      if (fs.existsSync(path.join(absolute(item.directory),areas[kind]))) return modern;
    }
  }
  return target;
}
let reverseState,reverseMoves,fileMoves;
function originalDirectory(dir) {
  const state=registry(),ref=rel(absolute(dir));
  if (reverseState!==state) {
    reverseState=state;
    reverseMoves=state.moves.map(move=>({from:move.to,to:move.from}));
    fileMoves=new Map();
    for (const move of state.moves) {
      const parent=path.posix.dirname(slash(move.to));
      if (!fileMoves.has(parent)) fileMoves.set(parent,[]);
      fileMoves.get(parent).push(move);
    }
  }
  let result=ref;
  const seen=new Set();
  for (;;) {
    if (seen.has(result) || seen.size>reverseMoves.length+1) throw Error('OUTPUT_MOVE_CYCLE');
    seen.add(result);
    const move=longest(result,reverseMoves);
    // A renamed file supplies the historical base only for its immediate containing directory.
    const file=move?.from===result ? undefined : fileMoves.get(result)?.find(entry=>{
      const final=absolute(mapped(slash(entry.to),state.moves,state));
      return fs.statSync(final,{throwIfNoEntry:false})?.isFile();
    });
    const next=file ? path.posix.dirname(slash(file.from)) : move && move.to+result.slice(move.from.length);
    if (!next || next===result) return result===ref ? dir : absolute(result);
    result=rel(inside(absolute(next)));
  }
}
function owner(file) {
  const target=resolve(file);
  const state=registry();
  return [...Object.values(state.requirements),...Object.values(state.internal || {})].filter(i=>within(absolute(i.directory),target))
    .sort((a,b)=>b.directory.length-a.directory.length)[0];
}
function physical(directory) {
  const dir=absolute(directory);
  if (!testing || within(storage,dir)) return dir;
  if (within(path.join(ROOT,'output'),dir) || within(path.join(ROOT,'.test-workbench/output-internal'),dir)) return path.join(storage,rel(dir));
  return dir;
}
function area(itemOrDir,kind,...segments) {
  if (!Object.hasOwn(areas,kind)) throw Error('OUTPUT_AREA_INVALID');
  const location=typeof itemOrDir==='string' ? itemOrDir : itemOrDir.dir || itemOrDir.directory;
  const dir=absolute(location);
  const modern=path.join(dir,areas[kind]),old=path.join(dir,legacy[kind]);
  // In a legacy tree use old area names even when a particular subfolder is not present yet.
  const oldTree=!fs.existsSync(path.join(dir,areas.docs)) && oldAreas.some(([,v])=>fs.existsSync(path.join(dir,v)));
  const base=!fs.existsSync(modern) && (oldTree || fs.existsSync(old)) ? old : modern;
  if (segments.some(s=>typeof s!=='string'||path.win32.isAbsolute(s)||/^[a-z]:/i.test(s)||s.split(/[\\/]/).includes('..'))) throw Error('OUTPUT_AREA_ESCAPE');
  return path.join(base,...segments);
}
// The portable installer links only the engine's output root to its owning workspace.
// Never accept a redirected workspace, nested junction, or arbitrary marker target.
function installedOutput(dir) {
  if (testing || dir!==OUTPUT) return false;
  const workspace=path.resolve(ROOT,'../..');
  if (ROOT!==path.join(workspace,'.test-workbench','agent-auto-test')) return false;
  try {
    const marker=path.join(ROOT,'.dsh-install.json');
    if (!fs.lstatSync(marker).isFile() || fs.realpathSync(ROOT)!==ROOT) return false;
    const info=JSON.parse(fs.readFileSync(marker,'utf8'));
    const target=path.join(workspace,'output');
    return info.owner==='@agent-auto-test/dsh' && info.workspace===workspace &&
      fs.lstatSync(target).isDirectory() && fs.realpathSync(dir)===target;
  } catch { return false; }
}
function ensureDirectory(dir) {
  const relative=rel(inside(dir));
  let next=ROOT;
  for (const part of relative.split('/')) {
    next=path.join(next,part);
    const entry=fs.lstatSync(next,{throwIfNoEntry:false});
    if (entry && (!entry.isDirectory() || entry.isSymbolicLink()) && !installedOutput(next)) throw Error('OUTPUT_DIRECTORY_UNSAFE');
    if (!entry) fs.mkdirSync(next,{recursive:true});
  }
}
function materialize(item) {
  const dir=physical(item.directory);
  const base=item.category==='internal' ? internal : OUTPUT;
  if (!within(base,dir) || dir===base) throw Error('OUTPUT_DIRECTORY_INVALID');
  ensureDirectory(dir);
  const file=path.join(dir,'manifest.json');
  const stat=fs.lstatSync(file,{throwIfNoEntry:false});
  if (stat && !stat.isFile()) throw Error('OUTPUT_MANIFEST_UNSAFE');
  const previous=stat ? JSON.parse(fs.readFileSync(file,'utf8')) : {};
  if (previous.key && previous.key!==item.key && !item.aliases?.includes(previous.key)) throw Error('OUTPUT_MANIFEST_CONFLICT');
  const record={...item,directory:rel(dir)};
  delete record.dir;
  for (const kind of Object.keys(areas)) ensureDirectory(area(dir,kind));
  const manifest={...previous,...record};
  delete manifest.dir;
  if (!stat || JSON.stringify(previous)!==JSON.stringify(manifest)) atomicWrite(file,JSON.stringify(manifest,null,2)+'\n');
  return {...record,dir};
}
function requirement(input={}) {
  // A display title alone is never proof that two distinct requests share a source.
  if (!layout.associationIds(input).length) {
    const aliases=layout.identifiers(input);
    input={...input,key:'LOCAL-'+crypto.randomUUID(),aliases};
  }
  const request=layout.normalize(input);
  return update(state=>{
    const entries=request.category==='internal' ? (state.internal ||= {}) : state.requirements;
    const ids=layout.associationIds(request);
    const matches=Object.values(entries).filter(i=>layout.associationIds(i).some(id=>ids.includes(id)));
    if (matches.length>1) throw Error('OUTPUT_ASSOCIATION_AMBIGUOUS');
    let item=matches[0];
    if (item) {
      const combined=[...new Set([...layout.identifiers(item),...layout.identifiers(request)])];
      layout.validateAssociation(combined);
      const aliases=combined.filter(id=>id!==item.key);
      const sourceUrls=[...new Set([...(item.sourceUrls || []),item.url,...request.sourceUrls].filter(Boolean))];
      item={...item,aliases,url:item.url || request.url,sourceUrls};
    } else {
      if (Object.hasOwn(entries,request.key)) throw Error('OUTPUT_ASSOCIATION_AMBIGUOUS');
      const occupied=new Set(Object.values(entries).map(i=>slash(path.relative(storage,physical(i.directory)))));
      const candidate=planItem(input,occupied);
      const parent=path.posix.dirname(candidate.directory),dir=physical(parent);
      if (fs.existsSync(dir)) for (const name of fs.readdirSync(dir)) occupied.add(parent+'/'+name);
      item=planItem({...input,createdAt:candidate.createdAt},occupied);
    }
    const installed=materialize(item);
    entries[item.key]={...installed};delete entries[item.key].dir;
    return installed;
  });
}
// Only replace the generated placeholder for the same full TAPD identity.
function titlePlan(url,title,state=registry()) {
  const key=identity(url),item=state.requirements[key];
  if (!/^TAPD-\d{10,}$/.test(key) || item?.category!=='requirement' ||
      !/\/\d+_未命名需求(?:_\d+)?$/.test(item.directory) || !title?.trim() ||
      /^story_\d+$/i.test(title.trim())) return;
  const from=physical(item.directory);
  const expected=physical(planItem(item).directory);
  if (path.dirname(from)!==path.dirname(expected) || !within(OUTPUT,from) ||
      !path.basename(expected).endsWith('_未命名需求')) return;
  const planned=planItem({...item,title});
  const to=physical(planned.directory);
  if (path.dirname(to)!==path.dirname(from) || to===expected ||
      fs.lstatSync(to,{throwIfNoEntry:false}) || Object.values(state.requirements).some(x=>x.directory===rel(to))) return;
  return {key,from:rel(from),to:rel(to),title:planned.title};
}
// Windows can deny renaming a watched directory while allowing its children to move.
function moveTitleTree(from,to,undo) {
  const stat=fs.lstatSync(from);
  if (stat.isSymbolicLink() || fs.lstatSync(to,{throwIfNoEntry:false})) throw Error('OUTPUT_TITLE_MOVE_UNSAFE');
  try {
    fs.renameSync(from,to);
    undo.push(()=>fs.renameSync(to,from));
    return;
  } catch(error) {
    if (!stat.isDirectory() || !['EPERM','EACCES','EBUSY'].includes(error.code)) throw error;
  }
  fs.mkdirSync(to);
  undo.push(()=>fs.rmdirSync(to));
  for (const name of fs.readdirSync(from)) moveTitleTree(path.join(from,name),path.join(to,name),undo);
  fs.rmdirSync(from);
  undo.push(()=>fs.mkdirSync(from));
}
function promoteTitle(url,title,reviewed) {
  const plan=reviewed || titlePlan(url,title);
  if (!plan) return;
  const undo=[];
  const from=absolute(plan.from),to=absolute(plan.to);
  return update(state=>{
    const current=titlePlan(url,title,state);
    if (!current || ['key','from','to','title'].some(k=>current[k]!==plan[k])) throw Error('OUTPUT_TITLE_PLAN_STALE');
    for (let p=from;p!==ROOT;p=path.dirname(p)) {
      const stat=fs.lstatSync(p);
      if ((!stat.isDirectory() || stat.isSymbolicLink()) && !installedOutput(p)) throw Error('OUTPUT_DIRECTORY_UNSAFE');
    }
    const file=path.join(from,'manifest.json');
    if (!fs.lstatSync(file).isFile()) throw Error('OUTPUT_MANIFEST_UNSAFE');
    const original=fs.readFileSync(file,'utf8');
    const manifest=JSON.parse(original);
    if (manifest.key!==plan.key || manifest.directory!==plan.from) throw Error('OUTPUT_MANIFEST_CONFLICT');
    // Automatic promotion is limited to an empty scaffold or one unstarted workflow.
    if (!reviewed) {
      let workflows=0;
      const pending=[from];
      while (pending.length) {
        const parent=pending.pop();
        for (const entry of fs.readdirSync(parent,{withFileTypes:true})) {
          const name=path.join(parent,entry.name);
          if (entry.isDirectory()) {pending.push(name);continue;}
          if (name===file) continue;
          if (!entry.isFile() || entry.name!=='workflow.json' || ++workflows>1 ||
              Object.keys(JSON.parse(fs.readFileSync(name,'utf8')).artifacts || {}).length) return;
        }
      }
    }
    const item={...state.requirements[plan.key],title:plan.title,directory:plan.to};
    state.moves.push({from:plan.from,to:plan.to});
    for (const index of [state.tasks,state.runs]) for (const [id,ref] of Object.entries(index)) {
      if (prefix(slash(ref),plan.from)) index[id]=plan.to+slash(ref).slice(plan.from.length);
    }
    state.requirements[plan.key]=item;
    moveTitleTree(from,to,undo);
    atomicWrite(path.join(to,'manifest.json'),JSON.stringify({...manifest,...item},null,2)+'\n');
    undo.push(()=>atomicWrite(path.join(to,'manifest.json'),original));
    return {...item,dir:to};
  },()=>{
    for (const restore of undo.reverse()) restore();
  });
}
function taskFile(id) {return resolve(path.join(ROOT,'.test-workbench','tasks',id,'task.yaml'));}
function runFile(id) {return resolve(path.join(ROOT,'.test-workbench','runs',id,'run.yaml'));}
function register(kind,id,file) {
  if (!['tasks','runs'].includes(kind) || id==='__proto__') throw Error('OUTPUT_INDEX_INVALID');
  update(state=>{state[kind][id]=rel(inside(file));});
}
function nextSequence(base,prefix) {
  let max=0;
  for (const name of fs.readdirSync(base)) {
    if (!name.startsWith(prefix)) continue;
    const digits=name.slice(prefix.length);
    if (/^\d{3,}$/.test(digits)) max=Math.max(max,Number(digits));
  }
  if (!Number.isSafeInteger(max+1)) throw Error('OUTPUT_SEQUENCE_INVALID');
  return max+1;
}
// Batch-local hint only. mkdir remains the authority when other processes allocate.
function allocator(base,prefix='') {
  if (typeof prefix!=='string' || /[\\/:]/.test(prefix)) throw Error('OUTPUT_PREFIX_INVALID');
  fs.mkdirSync(base,{recursive:true});
  let n=nextSequence(base,prefix);
  return () => {
    while(Number.isSafeInteger(n)) {
      const dir=path.join(base,prefix+String(n++).padStart(3,'0'));
      try{fs.mkdirSync(dir);return dir;}catch(e){if(e.code!=='EEXIST')throw e;}
    }
    throw Error('OUTPUT_SEQUENCE_INVALID');
  };
}
function allocate(base,prefix='') {return allocator(base,prefix)();}
function taskDirectory(task) {
  if (internalSource(task.case_source.ref)) return path.join(ROOT,'.test-workbench','tasks',safe(task.test_task_id));
  const item=owner(absolute(task.case_source.ref)) || requirement({title:task.title,key:task.requirement_id});
  return area(item,'analysis','tasks',safe(task.test_task_id));
}
function runDirectory(task,id,date=new Date()) {
  if(internalSource(task.case_source.ref)) return path.join(ROOT,'.test-workbench','runs',safe(id));
  const item=owner(taskFile(task.test_task_id)) || owner(absolute(task.case_source.ref)) || requirement({title:task.title,key:task.requirement_id || task.test_task_id});
  const timestamp=new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hour12:false}).format(date).replace(/[-:]/g,'').replace(' ','_');
  const base=area(item,'runs'),prefix=timestamp+'_';
  const count=fs.existsSync(base) ? nextSequence(base,prefix) : 1;
  return path.join(base,prefix+String(count).padStart(3,'0'));
}
function reserveRunDirectory(task,id) {
  if(internalSource(task.case_source.ref)) {const dir=runDirectory(task,id);fs.mkdirSync(dir,{recursive:true});return dir;}
  for(;;) {
    const dir=runDirectory(task,id);fs.mkdirSync(path.dirname(dir),{recursive:true});
    try{fs.mkdirSync(dir);return dir;}catch(e){if(e.code!=='EEXIST')throw e;}
  }
}
let revisionIndex,revisionStamp;
function archivedSource(revision) {
  const file=path.join(path.dirname(registryFile),'output-migration','plan.json');
  const stat=fs.statSync(file,{throwIfNoEntry:false});
  if (!stat) return;
  const key=`${stat.ino}:${stat.mtimeMs}:${stat.size}`;
  if (!revisionIndex || revisionStamp!==key) {
    revisionIndex=new Map();
    for (const e of JSON.parse(fs.readFileSync(file,'utf8')).entries) for (const f of e.files) {
      const target=inside(path.join(ROOT,e.to,f.path || ''));
      if (!/\.(json|md|yaml|yml)$/i.test(target)) continue;
      const hash=f.sha256.replace(/^sha256:/,'');
      if (!revisionIndex.has(hash)) revisionIndex.set(hash,[]);
      revisionIndex.get(hash).push(target);
    }
    revisionStamp=key;
  }
  const hash=String(revision).replace(/^sha256:/,'');
  for (const source of revisionIndex.get(hash) || []) {
    const file=resolve(source);
    if (fs.statSync(file,{throwIfNoEntry:false})?.isFile() && crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')===hash) return file;
  }
}
module.exports={ROOT,OUTPUT,installedOutput,registryFile,registry,save,rel,inside,resolve,safe,identity,requirement,titlePlan,promoteTitle,owner,taskFile,runFile,register,taskDirectory,runDirectory,reserveRunDirectory,internalSource,originalDirectory,allocate,allocator,archivedSource,categories,area,planItem,materialize};
