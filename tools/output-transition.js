'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const store=require('./output-store'),snap=require('./output-snapshot'),planner=require('./output-plan');
const {atomicWrite}=require('./atomic-write');
const home=path.join(path.dirname(store.registryFile),'output-v2');
const read=file=>JSON.parse(fs.readFileSync(file,'utf8'));
const write=(file,value)=>atomicWrite(file,JSON.stringify(value,null,2)+'\n');
const mkdir=dir=>fs.mkdirSync(dir,{recursive:true});
const registryBytes=()=>fs.existsSync(store.registryFile)?fs.readFileSync(store.registryFile):Buffer.alloc(0);
function create(dir=path.join(home,Date.now()+'-'+crypto.randomUUID().slice(0,8))) {
  dir=path.resolve(dir);
  if(path.dirname(dir)!==home || !/^[\w-]+$/.test(path.basename(dir)))throw Error('INVALID_PLAN_DIRECTORY');
  mkdir(dir);
  const file=path.join(dir,'plan.json'),inventory=path.join(dir,'tree.json');
  if(fs.existsSync(file))throw Error('MIGRATION_PLAN_EXISTS');
  const tree=fs.existsSync(inventory)?read(inventory):snap.scan(store.OUTPUT);
  if(!fs.existsSync(inventory))write(inventory,tree);
  const bytes=registryBytes();
  const plan={version:2,root:store.OUTPUT,created_at:new Date().toISOString(),registry:snap.digest(bytes),inventory:snap.hash(inventory),...planner.compile(tree,path.basename(dir),store.registry())};
  fs.writeFileSync(path.join(dir,'registry.before'),bytes,{flag:'wx'});
  write(file,plan);write(path.join(dir,'unresolved.json'),plan.unresolved);
  write(path.join(dir,'journal.json'),{status:'planned',hash:snap.hash(file)});
  return {plan:file,noop:plan.noop,...plan.stats};
}
function context(file){
  file=path.resolve(file);const dir=path.dirname(file),get=name=>path.join(dir,name);
  if(path.dirname(dir)!==home||path.basename(file)!=='plan.json'||fs.realpathSync(dir)!==dir)throw Error('INVALID_PLAN_PATH');
  const plan=read(file),journal=read(get('journal.json'));
  if(plan.version!==2||plan.root!==store.OUTPUT||plan.id!==path.basename(dir)||journal.hash!==snap.hash(file)||plan.inventory!==snap.hash(get('tree.json'))||snap.hash(get('registry.before'))!==plan.registry)throw Error('MIGRATION_PLAN_CHANGED');
  const tree=read(get('tree.json')),map=planner.mapper(new Map(plan.routes));
  const internal=path.join(path.dirname(store.OUTPUT),'.test-workbench','output-history',plan.id);
  const final=name=>store.inside(path.resolve(store.ROOT,map(name)));
  function stage(file){
    for(const [root,folder] of [[store.OUTPUT,'next'],[internal,'private']]){
      if(file===root)return get(folder);
      if(file.startsWith(root+path.sep))return snap.join(get(folder),path.relative(root,file));
    }
    throw Error('INVALID_STAGE_PATH: '+file);
  }
  function log(status,extra={}){
    Object.assign(journal,extra,{status,at:new Date().toISOString()});write(get('journal.json'),journal);
    fs.appendFileSync(get('events.jsonl'),JSON.stringify(journal)+'\n');
  }
  return {plan,journal,tree,get,stage,final,internal,log};
}
function current(c){
  if(snap.digest(registryBytes())!==c.plan.registry)throw Error('MIGRATION_REGISTRY_CHANGED');
  snap.compare(c.tree,snap.scan(store.OUTPUT,false),true);
}
function backup(file){
  const c=context(file),{tree,get,journal,log,plan}=c;
  if(plan.noop||journal.status!=='planned')return journal;
  current(c);
  const dest=get('backup');mkdir(dest);
  for(const d of tree.dirs)mkdir(snap.join(dest,d));
  for(const f of tree.files){
    const target=snap.join(dest,f.path),source=snap.join(store.OUTPUT,f.path);
    if(!fs.existsSync(target))fs.copyFileSync(source,target,fs.constants.COPYFILE_EXCL);
    if(!fs.lstatSync(target).isFile()||snap.hash(target)!==f.sha256)throw Error('MIGRATION_BACKUP_FAILED: '+f.path);
  }
  log('backed-up',{files:tree.files.length});return journal;
}
function stageTree(c){
  const {tree,plan,stage,final,get,log}=c;
  const targets=new Map(),times=new Map();
  for(const folder of ['private','next'])mkdir(get(folder));
  for(const name of Object.values(store.categories))mkdir(stage(path.join(store.OUTPUT,name)));
  for(const name of tree.dirs){const to=final(name);targets.set(name,to);mkdir(stage(to));}
  for(const f of tree.files){
    const source=snap.join(get('backup'),f.path),to=final(f.path),copy=stage(to);
    targets.set(f.path,to);times.set(f.path,f.mtime/1000);mkdir(path.dirname(copy));
    if(!fs.existsSync(copy))fs.copyFileSync(source,copy,fs.constants.COPYFILE_EXCL);
    if(!fs.lstatSync(copy).isFile()||snap.hash(copy)!==f.sha256)throw Error('MIGRATION_COPY_FAILED: '+f.path);
    fs.utimesSync(copy,f.mtime/1000,f.mtime/1000);
  }
  for(const item of plan.items){
    const dir=stage(path.resolve(store.ROOT,item.directory));
    for(const area of Object.values(require('./output-layout').areas))mkdir(path.join(dir,area));
    const manifest=path.join(dir,'manifest.json');
    if(fs.existsSync(manifest))throw Error('OUTPUT_MANIFEST_OCCUPIED');
    const refs=kind=>Object.keys(plan.records[kind]).filter(id=>plan.records[kind][id].startsWith(item.directory+'/'));
    write(manifest,{...item,tasks:refs('tasks'),runs:refs('runs'),historical_paths:item.sources.map(s=>s.directory)});
  }
  const result=require('./output-relink').build(tree,targets,store.OUTPUT,stage);
  for(const change of result.changes){
    const copy=stage(final(change.path));if(snap.hash(copy)!==change.sha256)throw Error('RELINK_FAILED');
    fs.utimesSync(copy,times.get(change.path),times.get(change.path));
  }
  write(get('links.json'),result);
  log('staged',{rewritten:result.changes.length,missing:result.missing.length});
}
function locked(action){
  const file=store.registryFile+'.lock',fd=fs.openSync(file,'wx');
  try{return action();}finally{fs.closeSync(fd);fs.unlinkSync(file);}
}
function move(from,to){
  store.inside(from);store.inside(to);
  const existing=fs.existsSync(to);
  if(!fs.lstatSync(from).isDirectory()||(existing&&(to!==store.OUTPUT||!fs.lstatSync(to).isDirectory())))throw Error('MIGRATION_MOVE_CONFLICT: '+to);
  mkdir(path.dirname(to));
  if(!existing)try {fs.renameSync(from,to);return;}catch(e){if(!['EPERM','EACCES','EBUSY'].includes(e.code))throw e;}
  // Windows can pin a directory without pinning its children. Undo partial moves in reverse order.
  const done=[];
  function split(src,dest){
    if(!fs.existsSync(dest)){fs.mkdirSync(dest);done.push(()=>fs.rmdirSync(dest));}
    for(const name of fs.readdirSync(src)){
      const a=snap.join(src,name),b=snap.join(dest,name);
      if(fs.existsSync(b)){
        if(to===store.OUTPUT && fs.lstatSync(a).isDirectory() && fs.lstatSync(b).isDirectory()){split(a,b);continue;}
        throw Error('MIGRATION_TARGET_EXISTS: '+b);
      }
      try{fs.renameSync(a,b);done.push(()=>fs.renameSync(b,a));}
      catch(e){if(!fs.lstatSync(a).isDirectory()||!['EPERM','EACCES','EBUSY'].includes(e.code))throw e;split(a,b);}
    }
    try{fs.rmdirSync(src);done.push(()=>fs.mkdirSync(src));}
    catch(e){if(from!==store.OUTPUT||!['EPERM','EACCES','EBUSY','ENOTEMPTY'].includes(e.code)||snap.scan(src,false).files.length)throw e;}
  }
  try{split(from,to);}catch(e){for(const undo of done.reverse())undo();throw e;}
}
function resumeStage(c){
  const {tree,get,final,stage,log}=c;
  current(c);
  const targets=new Map(),previous=read(get('links.json'));
  const changed=new Map(previous.changes.map(row=>[row.path,row.sha256]));
  for(const d of tree.dirs)targets.set(d,final(d));
  for(const f of tree.files){
    const to=final(f.path),copy=stage(to);targets.set(f.path,to);
    if(snap.hash(copy)!==(changed.get(f.path)||f.sha256))throw Error('STAGE_CHANGED: '+f.path);
    if(changed.has(f.path))fs.copyFileSync(snap.join(get('backup'),f.path),copy);
  }
  const result=require('./output-relink').build(tree,targets,store.OUTPUT,stage);
  const times=new Map(tree.files.map(f=>[f.path,f.mtime/1000]));
  for(const f of result.changes)fs.utimesSync(stage(final(f.path)),times.get(f.path),times.get(f.path));
  write(get('links.json'),result);log('staged',{rewritten:result.changes.length,missing:result.missing.length});
}
function restoreRegistry(c){
  const bytes=fs.readFileSync(c.get('registry.before'));
  if(bytes.length)atomicWrite(store.registryFile,bytes);
  else if(fs.existsSync(store.registryFile))fs.renameSync(store.registryFile,c.get('registry.after'));
}
function apply(file){
  backup(file);
  const c=context(file),{journal,plan,get,internal,log}=c;
  if(plan.noop)return {status:'unchanged'};
  if(journal.status==='applied')return journal;
  if(journal.status==='switching'&&!fs.existsSync(get('original'))&&fs.existsSync(get('next'))&&fs.existsSync(get('private')))resumeStage(c);
  if(journal.status==='backed-up')stageTree(c);
  if(journal.status!=='staged')throw Error('MIGRATION_NOT_READY: '+journal.status);
  return locked(()=>{
    current(c);
    if(fs.existsSync(internal))throw Error('PRIVATE_TARGET_EXISTS');
    log('switching');
    try{move(store.OUTPUT,get('original'));}catch(e){log('staged',{lastError:e.message});throw e;}
    try{
      move(get('private'),internal);move(get('next'),store.OUTPUT);
      store.save(plan.records);require('./output-report').rebuildIndex();
      const after=snap.scan(store.OUTPUT,false);write(get('after.json'),after);
      log('applied',{registryAfter:snap.digest(registryBytes())});return journal;
    }catch(e){
      if(fs.existsSync(store.OUTPUT))move(store.OUTPUT,get('failed'));
      if(fs.existsSync(internal))move(internal,get('failed-private'));
      move(get('original'),store.OUTPUT);restoreRegistry(c);log('restored',{error:e.message});throw e;
    }
  });
}
function verify(file){
  const {tree,plan,get,final,journal}=context(file);
  if(!plan.noop&&journal.status!=='applied')throw Error('MIGRATION_NOT_APPLIED');
  const changes=plan.noop?[]:read(get('links.json')).changes;
  const hashes=new Map(changes.map(f=>[f.path,f.sha256])),issues=[];
  for(const f of tree.files){
    const dest=final(f.path);
    if(!fs.existsSync(dest)||snap.hash(dest)!==(hashes.get(f.path)||f.sha256))issues.push({file:f.path,reason:'missing-or-changed'});
  }
  for(const kind of ['tasks','runs'])for(const [id,ref] of Object.entries(plan.records[kind])){
    if(!fs.existsSync(store.resolve(ref)))issues.push({id,reason:'missing-'+kind});
  }
  const result={files:tree.files.length,rewritten:changes.length,issues};write(get('verification.json'),result);return result;
}
function rollback(file){
  const c=context(file),{get,journal,log,internal}=c;
  if(journal.status==='rolled-back')return journal;
  return locked(()=>{
    if(journal.status!=='applied'||snap.digest(registryBytes())!==journal.registryAfter)throw Error('ROLLBACK_REGISTRY_CHANGED');
    snap.compare(read(get('after.json')),snap.scan(store.OUTPUT,false),true);
    snap.compare(c.tree,snap.scan(get('original')));
    move(store.OUTPUT,get('rolled-back-output'));move(internal,get('rolled-back-private'));
    move(get('original'),store.OUTPUT);restoreRegistry(c);log('rolled-back');return journal;
  });
}
function audit(file){
  const {plan,get,journal}=context(file);
  return {...plan.stats,...journal,verification:fs.existsSync(get('verification.json'))?read(get('verification.json')).issues.length:null,unresolvedFile:get('unresolved.json'),links:get('links.json')};
}
function relink(file){
  const {plan,journal,get,tree,final,log}=context(file);
  return locked(()=>{
    if(journal.status!=='applied'||snap.digest(registryBytes())!==journal.registryAfter)throw Error('RELINK_STATE_CHANGED');
    snap.compare(read(get('after.json')),snap.scan(store.OUTPUT,false),true);
    const old=read(get('links.json')),candidates=new Set(old.missing.filter(x=>x.link&&!x.link.startsWith('/')).map(x=>x.path));
    const previous=new Map(old.changes.map(x=>[x.path,x]));
    const files=tree.files.filter(f=>candidates.has(f.path));
    const targets=new Map([...tree.dirs,...tree.files.map(f=>f.path)].map(name=>[name,final(name)]));
    const stage=new Map(),folder=get('relink-'+Date.now());mkdir(folder);
    for(const f of files){
      const copy=path.join(folder,snap.digest(f.path)+path.extname(f.path)),to=final(f.path);
      fs.copyFileSync(snap.join(get('backup'),f.path),copy,fs.constants.COPYFILE_EXCL);
      if(snap.hash(copy)!==f.sha256||snap.hash(to)!==(previous.get(f.path)?.sha256||f.sha256))throw Error('RELINK_SOURCE_CHANGED');
      stage.set(to,copy);
    }
    const result=require('./output-relink').build({files},targets,store.OUTPUT,to=>stage.get(to),read(get('registry.before')));
    const missing=[...old.missing.filter(x=>!candidates.has(x.path)),...result.missing];
    const additions=result.changes.filter(x=>previous.get(x.path)?.sha256!==x.sha256);
    for(const change of additions){
      const to=final(change.path),stat=fs.statSync(to);
      atomicWrite(to,fs.readFileSync(stage.get(to)));fs.utimesSync(to,stat.atime,stat.mtime);
      if(snap.hash(to)!==change.sha256)throw Error('RELINK_HASH_CHANGED');
      previous.set(change.path,change);
    }
    write(get('links.json'),{changes:[...previous.values()],missing});
    write(get('after.json'),snap.scan(store.OUTPUT,false));
    log('applied',{rewritten:previous.size,missing:missing.length,repairs:additions.length});return journal;
  });
}
module.exports={create,backup,apply,verify,rollback,audit,relink};
