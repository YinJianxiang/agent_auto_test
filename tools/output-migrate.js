'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),YAML=require('yaml');
const store=require('./output-store');
const ROOT=store.ROOT;
const read=file=>{try{return path.extname(file)==='.json'?JSON.parse(fs.readFileSync(file,'utf8').replace(/^\uFEFF/,'')):YAML.parse(fs.readFileSync(file,'utf8'));}catch{return null;}};
function files(dir) {
  if(!fs.existsSync(dir))return [];
  if(fs.lstatSync(dir).isSymbolicLink())return [dir];
  if(fs.statSync(dir).isFile())return [dir];
  return fs.readdirSync(dir,{withFileTypes:true}).flatMap(e=>files(path.join(dir,e.name)));
}
const hash=file=>crypto.createHash('sha256').update(fs.lstatSync(file).isSymbolicLink()?fs.readlinkSync(file):fs.readFileSync(file)).digest('hex');
function movePhysical(from,to) {
  from=store.inside(from);to=store.inside(to);
  if(!fs.existsSync(to)) {
    try {fs.renameSync(from,to);return;}catch(e){if(!['EPERM','EBUSY','EACCES'].includes(e.code)||!fs.statSync(from).isDirectory())throw e;}
  }
  if(!fs.statSync(from).isDirectory())throw Error('MIGRATION_TARGET_EXISTS: '+to);
  fs.mkdirSync(to,{recursive:true});
  for(const name of fs.readdirSync(from))movePhysical(path.join(from,name),path.join(to,name));
  try {fs.rmdirSync(from);}catch(e){if(!['EPERM','EBUSY','EACCES','ENOTEMPTY'].includes(e.code))throw e;if(files(from).length)throw Error('MIGRATION_SOURCE_NOT_EMPTY: '+from);}
}
const business=/^(?:tapd-|story-|dingtalk-|client-|material-control-|requirement-|a9E05BDR|2781-|pause-one-|qat215-|auto-delete-|short-wechat-|wechat-article-|newdz-assets|external-review|new-page-)/;
function details(dir) {
  const all=fs.statSync(dir).isDirectory()?fs.readdirSync(dir).filter(n=>/\.json$/.test(n)).map(n=>path.join(dir,n)):[];
  const workflow=read(path.join(dir,'workflow.json'));
  const nested=fs.statSync(dir).isDirectory()?fs.readdirSync(dir,{withFileTypes:true}).filter(e=>e.isDirectory()&&!['build-checkout','latest-code','node_modules'].includes(e.name)).flatMap(e=>['document.json','evidence.json','rules.json'].map(n=>path.join(dir,e.name,n))):[];
  const ordered=[fs.statSync(dir).isFile()?dir:null,workflow?.artifacts?.evidence?.file,...all.filter(f=>/(document|evidence|requirement|source|fetch)/i.test(path.basename(f))),...nested,path.join(dir,'workflow.json')].filter(Boolean);
  for(const file of ordered) {
    const v=read(file);if(!v)continue;
    if(v.source_packet?.file) {const source=read(path.resolve(path.dirname(file),v.source_packet.file));if(source?.requirement_documents)v.requirement_documents=source.requirement_documents;}
    const doc=v.requirement_documents?.find(d=>!d.parent_id) || v.requirement_documents?.[0];
    const url=workflow?.requirement_url || v.requirement_url || doc?.meta?.url || doc?.url || v.source?.url || v.url;
    const key=store.identity(url);
    if(key) return {url,key,title:doc?.meta?.title || doc?.title || v.title || v.goal || path.basename(dir)};
  }
  for(const name of ['requirement.md','README.md']) {
    const file=path.join(dir,name);if(!fs.existsSync(file))continue;
    const text=fs.readFileSync(file,'utf8'),url=text.match(/(?:来源|需求链接|原始需求|文档链接)[^\n]*?(https?:\/\/[^\s<>）)]+)/)?.[1];
    if(store.identity(url))return {url,key:store.identity(url),title:text.match(/^#\s+(.+)$/m)?.[1].replace(/\*/g,'')||path.basename(dir)};
  }
  const number=path.basename(dir).match(/(\d{19})/);
  return {key:number?'TAPD-'+number[1]:undefined,title:path.basename(dir)};
}
function apply(planFile) {
  const plan=read(planFile);if(!plan?.entries)throw Error('MIGRATION_PLAN_REQUIRED');
  const journalFile=planFile.replace(/\.json$/,'.journal.json'),journal=fs.existsSync(journalFile)?read(journalFile):{completed:[],status:'running'};
  for(const entry of plan.entries) {
    if(journal.completed.includes(entry.from))continue;
    const from=store.inside(path.join(ROOT,entry.from)),to=store.inside(path.join(ROOT,entry.to));
    const alreadyMoved=fs.existsSync(to)&&!fs.existsSync(from);
    if(fs.existsSync(to)&&!alreadyMoved && !fs.statSync(from).isDirectory())throw Error('MIGRATION_TARGET_EXISTS: '+to);
    if(!alreadyMoved) {
      for(const f of entry.files) {const original=path.join(from,f.path),file=fs.existsSync(original)?original:path.join(to,f.path);if(!fs.existsSync(file)||hash(file)!==f.sha256)throw Error('MIGRATION_SOURCE_CHANGED: '+file);}
      fs.mkdirSync(path.dirname(to),{recursive:true});movePhysical(from,to);
    }
    const state=store.registry();state.moves.push({from:entry.from,to:entry.to});if(entry.task_id)state.tasks[entry.task_id]=entry.to+'/task.yaml';if(entry.run_id)state.runs[entry.run_id]=entry.to+'/run.yaml';store.save(state);
    for(const f of entry.files)if(hash(path.join(to,f.path))!==f.sha256)throw Error('MIGRATION_VERIFY_FAILED: '+f.path);
    journal.completed.push(entry.from);require('./common').writeDocument(journalFile,journal);
  }
  journal.status='verified';journal.verified_at=new Date().toISOString();require('./common').writeDocument(journalFile,journal);return journal;
}
function rollback(planFile) {
  const plan=read(planFile),journalFile=planFile.replace(/\.json$/,'.journal.json'),journal=read(journalFile);
  if(!journal)throw Error('MIGRATION_JOURNAL_REQUIRED');
  for(const e of [...plan.entries].reverse())if(journal.completed.includes(e.from)) {
    const from=store.inside(path.join(ROOT,e.from)),to=store.inside(path.join(ROOT,e.to));
    if(fs.existsSync(from))throw Error('ROLLBACK_SOURCE_EXISTS: '+from);
    for(const f of e.files)if(hash(path.join(to,f.path))!==f.sha256)throw Error('ROLLBACK_CHANGED_FILE: '+f.path);
    fs.mkdirSync(path.dirname(from),{recursive:true});fs.renameSync(to,from);
    const state=store.registry();state.moves=state.moves.filter(m=>m.from!==e.from);if(e.task_id)delete state.tasks[e.task_id];if(e.run_id)delete state.runs[e.run_id];store.save(state);
    journal.completed=journal.completed.filter(f=>f!==e.from);require('./common').writeDocument(journalFile,journal);
  }
  journal.status='rolled-back';require('./common').writeDocument(journalFile,journal);return journal;
}
function verify(planFile) {
  const plan=read(planFile),issues=[];
  for(const e of plan.entries)for(const f of e.files){const target=path.join(ROOT,e.to,f.path);if(!fs.existsSync(target)||hash(target)!==f.sha256)issues.push({file:store.rel(target),reason:'missing-or-changed'});}
  return {files:plan.stats.files,issues};
}
function refine(planFile) {
  const plan=read(planFile),state=store.registry();
  if(state.moves.length)throw Error('REFINE_BEFORE_MIGRATION_ONLY');
  function assign(entry,item) {
    const old=store.registry().requirements[entry.requirement];
    const suffix=entry.to.slice(old.directory.length);entry.to=item.directory+suffix;entry.requirement=item.key;
  }
  for(const entry of plan.entries) {
    if(entry.task_id||entry.run_id||entry.from.startsWith('.test-workbench/evidence/'))continue;
    const d=details(path.join(ROOT,entry.from)),number=entry.from.match(/\d{19}/)?.[0];
    if(number)d.key='TAPD-'+number;
    if(d.key)assign(entry,store.requirement(d));
  }
  const find=ref=>{const absolute=path.resolve(ROOT,ref),relative=store.rel(absolute);return plan.entries.filter(e=>relative===e.from||relative.startsWith(e.from+'/')).sort((a,b)=>b.from.length-a.from.length)[0];};
  for(let pass=0;pass<3;pass++)for(const entry of plan.entries) {
    if(entry.task_id||entry.run_id)continue;
    const from=path.join(ROOT,entry.from),candidates=fs.statSync(from).isDirectory()?fs.readdirSync(from).filter(n=>/^(?:rules|rule-catalog|cases|generated|generation-input|current-report).*\.json$/.test(n)).map(n=>path.join(from,n)):[from];
    const owners=new Set();
    for(const file of candidates) {
      const v=read(file);if(!v)continue;
      const refs=[v.source_packet?.file,v.metadata?.rule_catalog,v.metadata?.understanding_catalog,v.metadata?.source_case,
        v.cases?.[0]?.metadata?.understanding_catalog,v.state_file,
        ...(v.metadata?.requirement_contract?.rules || []).flatMap(r=>(r.evidence_refs||[]).map(ref=>ref.file)),
        ...(v.cases||[]).slice(0,5).flatMap(c=>(c.metadata?.evidence_refs||[]).map(ref=>ref.file))];
      for(const ref of refs.filter(r=>typeof r==='string')) {
        const target=find(path.resolve(path.dirname(file),ref)) || find(ref);
        if(target&&target.requirement!==entry.requirement)owners.add(target.requirement);
      }
    }
    if(owners.size===1)assign(entry,store.registry().requirements[[...owners][0]]);
  }
  const taskOwners=new Map();
  for(const e of plan.entries.filter(e=>e.task_id)) {
    const task=read(path.join(ROOT,e.from,'task.yaml')),target=find(task.case_source.ref);
    if(target)assign(e,store.registry().requirements[target.requirement]);taskOwners.set(e.task_id,e.requirement);
  }
  const runOwners=new Map();
  for(const e of plan.entries.filter(e=>e.run_id)) {
    const run=read(path.join(ROOT,e.from,'run.yaml')),key=taskOwners.get(run.test_task_id);if(key)assign(e,store.registry().requirements[key]);runOwners.set(e.run_id,e);
  }
  for(const e of plan.entries.filter(e=>e.from.startsWith('.test-workbench/evidence/'))) {
    const run=runOwners.get(e.from.split('/').at(-1));if(run){e.to=run.to+'/evidence';e.requirement=run.requirement;}
  }
  // Extract actual case sources into numbered historical versions, retaining exact bytes.
  const extra=[],versions=new Map();
  for(const e of plan.entries) {
    if(e.task_id||e.run_id||!e.to.includes('/02-analysis/history/'))continue;
    const from=path.join(ROOT,e.from);if(!fs.statSync(from).isDirectory())continue;
    const names=[...new Set(e.files.map(f=>f.path.split('/')[0]))].filter(n=>/\.json$/.test(n));
    const sources=names.filter(n=>{if(!/(cases|bound|generated)/i.test(n))return false;const v=read(path.join(from,n));return Array.isArray(v?.cases);});
    if(!sources.length)continue;
    const version=(versions.get(e.requirement)||0)+1;versions.set(e.requirement,version);
    const item=store.registry().requirements[e.requirement];
    for(const name of sources) {
      const sourceFiles=e.files.filter(f=>f.path===name||f.path===name+'.table.md');
      for(const f of sourceFiles)extra.push({from:e.from+'/'+f.path,to:item.directory+'/03-cases/v'+String(version).padStart(3,'0')+'/history/'+path.basename(e.from)+'/'+f.path,requirement:e.requirement,files:[{...f,path:''}]});
      e.files=e.files.filter(f=>!sourceFiles.includes(f));
    }
  }
  // Child files move first, then the remaining source bundle. The parent mapping is less specific.
  plan.entries=[...extra,...plan.entries];
  for(const e of plan.entries)if(/^cases\/(generated|bound|sources)\//.test(e.from)) {
    const item=store.registry().requirements[e.requirement];e.to=item.directory+'/03-cases/v001/history/'+e.from.slice('cases/'.length);
  }
  const used=new Set(plan.entries.map(e=>e.requirement)),r=store.registry();
  for(const [key,item] of Object.entries(r.requirements))if(!used.has(key)){
    const dir=store.inside(path.join(ROOT,item.directory));if(fs.existsSync(dir)&&!fs.readdirSync(dir).length)fs.rmdirSync(dir);delete r.requirements[key];
  }store.save(r);
  plan.unresolved=plan.unresolved.filter(u=>{const e=find(u.source);return !e||e.requirement.startsWith('LOCAL-');});
  plan.stats={...plan.stats,bundles:plan.entries.length,requirements:used.size,unresolved:plan.unresolved.length};
  require('./common').writeDocument(planFile,plan);return plan.stats;
}
function audit(planFile) {
  const plan=read(planFile),verification=verify(planFile),dir=path.dirname(planFile);
  const gaps=read(path.join(dir,'report-errors.json'))||[];
  const unresolved=plan.unresolved.map(item=>({...item,new_path:store.rel(store.resolve(path.join(ROOT,item.source)))}));
  const result={created_at:new Date().toISOString(),...plan.stats,requirements:Object.keys(store.registry().requirements).length,verification,source_gaps:gaps,unresolved,retained_internal:plan.retained_internal};
  require('./common').writeDocument(path.join(dir,'verification.json'),verification);
  require('./common').writeDocument(path.join(store.OUTPUT,'迁移待核实.json'),result);
  const lines=['# 测试产物迁移结果','','统一入口：[测试需求与报告](index.html)','',
    `已实际迁移 ${plan.stats.files} 个文件，保留原始内容与 SHA256；校验差异 ${verification.issues.length}。`,
    `已关联 ${plan.stats.tasks} 个任务、${plan.stats.runs} 轮执行；共 ${result.requirements} 个归档目录，包含来源待核实材料。`,'',
    '## 阅读入口','','- 需求报告：需求目录的 05-report/index.html','- 用例及版本：需求目录的 03-cases/index.html',
    '- 执行过程：04-runs/轮次/cases/用例/attempt-001/index.html','- 原始迁移清单和逐文件哈希：本机 .test-workbench/local/output-migration/plan.json','',
    '## 历史缺口','',`${gaps.length} 轮执行存在历史来源缺口，已保留原始尝试记录并显示“历史来源待核实”，没有重跑或补造预期。`,
    `${unresolved.length} 项历史材料归属或来源需核实，完整条目见[待核实清单](迁移待核实.json)。`,'',
    'Git检出及框架内部配置留在 .test-workbench。Windows仍占用的空目录可能暂时保留，业务文件已迁入 output。','',
    '## 来源待核实的执行','',...gaps.map(g=>`- ${g.run_id}：${g.error}；${g.fallback || g.fallback_error}`),''];
  require('./common').atomicWrite(path.join(store.OUTPUT,'迁移说明.md'),lines.join('\n'));
  require('./output-report').rebuildIndex();return {files:plan.stats.files,requirements:result.requirements,source_gaps:gaps.length,unresolved:unresolved.length,verification_issues:verification.issues.length};
}
const transition=require('./output-transition');
const commands={plan:transition.create,backup:transition.backup,relink:transition.relink};
for(const [name,v1] of Object.entries({apply,verify,rollback,audit}))commands[name]=file=>read(file)?.version===1?v1(file):transition[name](file);
if(require.main===module) {
  const [command,file]=process.argv.slice(2);
  if(command==='dry-run'||Object.hasOwn(commands,command)){
    const result=commands[command==='dry-run'?'plan':command](file);
    console.log(JSON.stringify(result));if(result.issues?.length)process.exitCode=1;
  }
  else if(command==='refine'&&read(file)?.version===1)console.log(JSON.stringify(refine(file)));
  else if(command==='reports') {
    const previous=read(path.join(ROOT,'.test-workbench/local/output-migration/report-errors.json'))||[];
    const entries=Object.entries(store.registry().runs).filter(([id])=>file!=='gaps'||previous.some(e=>e.run_id===id));
    const errors=[];for(const [id,ref] of entries){try{
      const file=path.join(ROOT,ref),run=require('./run-state').loadRun(file),task=require('./test-task-state').loadTestTask(store.taskFile(run.test_task_id)),source=require('./test-task-state').resolveCaseSource(task);
      require('./output-report').renderRun(file,run,task,source,require('./run-state').summarizeRun(run),{deferIndex:true});
    }catch(e){
      const issue={run_id:id,error:e.message};errors.push(issue);
      try {
        const runFile=path.join(ROOT,ref),run=read(runFile),task=read(store.taskFile(run.test_task_id));
        const selected=[...new Set([...(task.selection?.case_ids||[]),...Object.keys(run.results||{})])];
        const cases=selected.map(case_id=>{
          const result=run.results?.[case_id] || {};
          const actual=result.attempts?.at(-1)?.actual || {},actions=actual.action_results || [],max=Math.max(-1,...actions.map(a=>a.index??-1),actual.failed_step??-1);
          return {case_id,title:case_id+'（历史源文件待核实）',expected:'用例源文件缺失或版本变化，原始预期无法确认',actions:Array.from({length:max+1},(_,index)=>({action:actions.find(a=>a.index===index)?.action || (actual.failed_step===index?actual.failed_action:null) || '动作配置未保存'}))};
        });
        const case_outcomes=Object.fromEntries(cases.map(c=>{const a=run.results[c.case_id]?.attempts?.at(-1);return [c.case_id,!a?'NOT_RUN':a.completed_at?a.outcome:'IN_PROGRESS'];}));
        const counts={};for(const status of Object.values(case_outcomes))counts[status]=(counts[status]||0)+1;
        require('./output-report').renderRun(runFile,run,{...task,selection:{mode:'all'}},{cases},{outcome:'REVIEW_REQUIRED',counts,case_outcomes,provenance_issue:e.message},{deferIndex:true});
        issue.fallback='raw-attempts-preserved';
      }catch(failure){issue.fallback_error=failure.message;}
    }}
    for(const item of Object.values(store.registry().requirements))require('./output-report').rebuildRequirement(item);
    require('./common').writeDocument(path.join(ROOT,'.test-workbench/local/output-migration/report-errors.json'),errors);console.log(JSON.stringify({runs:Object.keys(store.registry().runs).length,report_errors:errors}));
  } else throw Error('Use dry-run|plan|backup|apply|verify|rollback|reports|audit [plan.json]');
}
module.exports=commands;
