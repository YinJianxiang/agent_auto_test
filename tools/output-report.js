'use strict';
const fs=require('node:fs'),path=require('node:path');
const store=require('./output-store');
const {atomicWrite,writeDocument,redact}=require('./common');
const labels={PASS:'通过',FAIL:'失败',ERROR:'执行错误',BLOCKED:'阻塞',NO_DATA:'缺数据',SKIPPED:'跳过',NOT_RUN:'未执行',IN_PROGRESS:'执行中',NEEDS_RETEST:'待重测',PASS_REEVALUATED:'历史证据复核通过',REVIEW_REQUIRED:'历史来源待核实',INCOMPLETE:'未完成'};
const countsText=counts=>Object.entries(counts||{}).map(([k,v])=>(labels[k]||k)+' '+v).join('；');
function displayTime(value) {const date=new Date(value);return value&&Number.isFinite(date.getTime())?new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hour12:false}).format(date):value||'未记录';}
function clean(value) {
  let text=typeof value==='string'?value:JSON.stringify(redact(value??''),null,2);
  for(const [key,secret] of Object.entries(process.env)) if(secret && /PASSWORD|PASSWD|SECRET|TOKEN|COOKIE|AUTHORIZATION|LOGIN_CODE/i.test(key)) text=text.split(secret).join('[已隐藏]');
  return text;
}
const esc=value=>clean(value).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'",'&#39;');
function href(from,to) {return path.relative(path.dirname(from),store.resolve(to)).split(path.sep).map(encodeURIComponent).join('/');}
function link(from,to,label) {const file=store.resolve(to),relative=path.relative(store.ROOT,file);return !relative.startsWith('..')&&!path.isAbsolute(relative)&&fs.existsSync(file)?`<a href="${href(from,file)}">${esc(label)}</a>`:`<span class="muted">${esc(label)}（文件缺失）</span>`;}
function page(title,body) {return `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title><style>body{font:16px/1.65 system-ui,sans-serif;max-width:1240px;margin:32px auto;padding:0 24px;color:#172b4d;background:#f5f7fb}section{background:white;padding:20px;margin:18px 0;border:1px solid #dce3ed;border-radius:10px}h1,h2{line-height:1.3}table{border-collapse:collapse;width:100%;background:white;table-layout:fixed}th,td{text-align:left;padding:12px;border-bottom:1px solid #ddd;vertical-align:top;overflow-wrap:anywhere}th{background:#eaf0f8}.overview th:nth-child(1){width:26%}.overview th:nth-child(2){width:23%}.overview th:nth-child(3){width:25%}.overview th:nth-child(4){width:16%}.overview th:nth-child(5){width:10%}.run-cases th:nth-child(1){width:18%}.run-cases th:nth-child(2){width:8%}.run-cases th:nth-child(3){width:25%}.run-cases th:nth-child(4){width:36%}.run-cases th:nth-child(5){width:13%}a{color:#185ac5;display:inline-block}pre{white-space:pre-wrap;overflow-wrap:anywhere;background:#f0f3f8;padding:12px}.muted{color:#68768a}.PASS{color:#137333}.FAIL,.ERROR{color:#b42318}input,select{padding:10px;margin:8px;font:inherit}summary{cursor:pointer}details{margin:12px 0}img{max-width:100%}</style><h1>${esc(title)}</h1>${body}<script>function filter(){const q=document.querySelector('#q')?.value.toLowerCase()||'',s=document.querySelector('#status')?.value||'';document.querySelectorAll('tr[data-status]').forEach(r=>r.hidden=(!r.textContent.toLowerCase().includes(q)||(s&&r.dataset.status!==s)));}</script></html>`;}
function filters() {return `<input id="q" placeholder="搜索用例ID或标题" oninput="filter()"><select id="status" onchange="filter()"><option value="">全部状态</option>${Object.entries(labels).map(([k,v])=>`<option value="${k}">${v}</option>`).join('')}</select>`;}
function attemptDir(runFile,c,number) {return path.join(path.dirname(store.resolve(runFile)),'cases',store.safe(c.case_id)+'_'+store.safe(c.title),'attempt-'+String(number).padStart(3,'0'));}
function step(runFile,c,attempt,index,event) {
  const run=require('./run-state').loadRun(runFile),number=run.results[c.case_id].attempts.findIndex(a=>a.attempt_id===attempt)+1;
  const dir=attemptDir(runFile,c,number);fs.mkdirSync(dir,{recursive:true});
  fs.appendFileSync(path.join(dir,'steps.jsonl'),clean(redact({at:new Date().toISOString(),index:Number.isInteger(index)?index+1:null,...event})).replace(/\n\s*/g,'')+'\n');
}
function renderAttempt(runFile,c,attempt,number) {
  const dir=attemptDir(runFile,c,number),file=path.join(dir,'index.html');fs.mkdirSync(dir,{recursive:true});
  writeDocument(path.join(dir,'result.json'),JSON.parse(clean(redact({case_id:c.case_id,title:c.title,expected:c.expected,preconditions:c.preconditions,attempt}))));
  const actual=attempt.actual || {},actions=Array.isArray(actual.action_results)?actual.action_results:[];
  let events=[];const log=path.join(dir,'steps.jsonl');
  if(fs.existsSync(log)) events=fs.readFileSync(log,'utf8').trim().split('\n').filter(Boolean).map(x=>JSON.parse(x));
  const history=events.length ? '实时逐步记录' : actions.length ? '历史结果整理；原始逐步时间记录缺失' : '历史执行过程缺失';
  const steps=(c.actions || []).map((action,i)=>{
    const result=actions.find(a=>a.index===i),live=events.filter(e=>e.index===i+1);
    return {index:i+1,action:action.action,input:redact(action),status:result?'已完成':actual.failed_step===i?'失败':live.length?'已开始，未确认完成':'未记录执行',result:result || null,events:live};
  });
  const evidence=(attempt.evidence || []).map((ref,i)=>link(file,path.resolve(store.ROOT,ref),'证据 '+(i+1))).join(' · ');
  const md=[`# ${c.case_id} ${c.title}`,'',`尝试：${attempt.attempt_id}`,`状态：${attempt.completed_at?(labels[attempt.outcome]||attempt.outcome):'未完成'}`,`开始：${displayTime(attempt.started_at)}；结束：${attempt.completed_at?displayTime(attempt.completed_at):'未结束'}`,`留痕：${history}`,'',`前置：${clean(c.preconditions)}`,`预期：${clean(c.expected)}`,`实际：${clean(actual.message||actual)}`,'','[结构化原始结果](result.json)','',...steps.map(s=>`## 第 ${s.index} 步 ${s.action} — ${s.status}\n\n输入：${clean(s.input)}\n\n结果：${clean(s.result)}\n\n时间记录：${clean(s.events)}`)];
  atomicWrite(path.join(dir,'execution.md'),md.join('\n'));
  atomicWrite(file,page(`${c.case_id} ${c.title}`,`<section><b class="${esc(attempt.outcome)}">${esc(labels[attempt.outcome]||attempt.outcome)}${attempt.completed_at?'':'（未完成）'}</b><p>开始：${esc(displayTime(attempt.started_at))}　结束：${esc(attempt.completed_at?displayTime(attempt.completed_at):'未结束')}（上海时间）</p><p>${esc(history)}</p><p>预期：${esc(c.expected)}</p><p>实际：${esc(actual.message==='All actions completed successfully'?'配置的操作和断言全部完成':actual.message||actual)}</p>${Number.isInteger(actual.failed_step)?`<p class="FAIL">失败位置：第 ${actual.failed_step+1} 步 · ${esc(actual.failed_action)}</p>`:''}<p>${evidence}</p><details><summary>原始结果与结构化差异</summary><pre>${esc(actual)}</pre></details></section>${steps.map(s=>`<section><h2>第 ${s.index} 步：${esc(s.action)} · ${esc(s.status)}</h2><p>${esc(s.events.map(e=>displayTime(e.at)+' '+e.phase).join(' → '))}</p><details><summary>操作输入</summary><pre>${esc(s.input)}</pre></details><p>结果：${esc(s.result|| (actual.failed_step===s.index-1?actual.message:'未保存步骤结果'))}</p>${(actual.step_evidence||[]).filter(e=>e.index===s.index-1).map(e=>link(file,path.resolve(store.ROOT,e.file),'查看步骤截图')).join(' · ')}</section>`).join('')}`));
  return file;
}
function renderRun(runFile,run,task,source,summary,options={}) {
  runFile=store.resolve(runFile);const dir=path.dirname(runFile),file=path.join(dir,'index.html');
  const cases=require('./case-source').selectCases(source,task.selection);
  const rows=cases.map(c=>{
    const attempts=run.results?.[c.case_id]?.attempts || [],files=attempts.map((a,i)=>renderAttempt(runFile,c,a,i+1));
    const caseFile=path.join(dir,'cases',store.safe(c.case_id)+'_'+store.safe(c.title),'index.html');fs.mkdirSync(path.dirname(caseFile),{recursive:true});
    atomicWrite(caseFile,page(c.case_id+' '+c.title,`<p>预期：${esc(c.expected)}</p>${files.length?files.map((f,i)=>`<p>${link(caseFile,f,'第 '+(i+1)+' 次尝试')} · ${esc(attempts[i].outcome)} · ${esc(attempts[i].started_at)}</p>`).join(''):'<p>尚未执行，没有执行证据。</p>'}`));
    const latest=attempts.at(-1),status=summary.case_outcomes?.[c.case_id] || 'NOT_RUN';
    return {case_id:c.case_id,title:c.title,status,expected:c.expected,actual:latest?.actual,attempts:attempts.length,file:store.rel(caseFile)};
  });
  const table=items=>`<table class="run-cases"><thead><tr><th>用例</th><th>状态</th><th>预期</th><th>实际 / 失败位置</th><th>过程</th></tr></thead><tbody>${items.map(c=>`<tr data-status="${esc(c.status)}"><td>${esc(c.case_id)}<br>${esc(c.title)}</td><td class="${esc(c.status)}">${esc(labels[c.status]||c.status)}</td><td>${esc(c.expected)}</td><td>${esc(c.actual?.message || c.actual || '未记录')}${Number.isInteger(c.actual?.failed_step)?'<br>第 '+(c.actual.failed_step+1)+' 步':''}</td><td>${link(file,path.join(store.ROOT,c.file),'查看执行过程')}<br>${c.attempts} 次尝试</td></tr>`).join('')}</tbody></table>`;
  const bad=rows.filter(c=>!['PASS','NOT_RUN'].includes(c.status));
  writeDocument(path.join(dir,'summary.json'),{run_id:run.run_id,task_id:task.test_task_id,case_source_revision:run.case_source_revision,created_at:run.created_at,updated_at:run.updated_at,summary,cases:rows});
  atomicWrite(file,page(task.title || task.test_task_id,`<section><h2>本轮结论：${esc(labels[summary.outcome]||summary.outcome)}</h2>${summary.provenance_issue?`<p class="FAIL">${esc(summary.provenance_issue)}。下方状态仅转录历史结果，不代表已重新验证。</p>`:''}<p>执行状态：${esc(labels[run.status] || run.status)}；计划 ${rows.length} 条；${esc(countsText(summary.counts))}</p><p>本轮执行结果不代表完整需求验收。${esc(labels[summary.business_verification?.status] || summary.business_verification?.status || '')}</p><p>Run：${esc(run.run_id)}　用例版本：${esc(run.case_source_revision)}</p>${link(file,path.join(dir,'report.md'),'完整 Markdown 报告')}</section><h2>异常用例（${bad.length}）</h2>${bad.length?table(bad):'<p>本轮无已记录的异常用例。</p>'}<h2>全部用例</h2>${filters()}${table(rows)}`));
  const owner=store.owner(runFile);if(owner&&!options.deferIndex) rebuildRequirement(owner);
  return file;
}
function rebuildRequirement(item) {
  const dir=path.join(store.ROOT,item.directory),file=path.join(dir,'05-report','index.html');fs.mkdirSync(path.dirname(file),{recursive:true});
  rebuildCases(item);
  const runs=Object.values(store.registry().runs).map(f=>path.join(store.ROOT,f)).filter(f=>f.startsWith(dir+path.sep)).map(f=>path.join(path.dirname(f),'summary.json')).filter(fs.existsSync).map(f=>({file:f,...JSON.parse(fs.readFileSync(f,'utf8'))})).sort((a,b)=>(b.created_at||'').localeCompare(a.created_at||''));
  const currentFiles=runs.map(r=>path.join(path.dirname(r.file),'current-report.json')).filter(fs.existsSync);
  const currentMap=new Map();
  for(const f of currentFiles)try {const p=JSON.parse(fs.readFileSync(f,'utf8')),c=JSON.parse(fs.readFileSync(store.resolve(p.state_file),'utf8'));if(!currentMap.has(c.group))currentMap.set(c.group,c);}catch{}
  const currents=[...currentMap.values()].sort((a,b)=>b.updated_at.localeCompare(a.updated_at));
  const gaps=runs.filter(r=>r.summary?.provenance_issue);
  const currentBody=currents.length?`<h2>当前已登记用例状态</h2><p>已登记 ${currents.length} 个范围；各范围可能重叠，分别展示，不累加为需求覆盖率。</p>${gaps.length?`<p class="FAIL">${gaps.length} 轮历史执行的来源待核实；查看相应轮次的原始证据。</p>`:''}${filters()}`+currents.map(current=>`<details open><summary>${esc(current.group)} · ${esc(countsText(current.counts))}</summary><p>更新时间：${esc(current.updated_at)}</p><table><tr><th>用例</th><th>状态</th><th>实际</th><th>执行过程</th></tr>${[...current.cases].sort((a,b)=>(a.status==='PASS')-(b.status==='PASS')).map(c=>{const r=runs.find(r=>r.run_id===c.latest?.source),entry=r?.cases?.find(x=>x.case_id===c.case_id);return `<tr data-status="${esc(c.status)}"><td>${esc(c.case_id)} ${esc(c.title)}</td><td>${esc(labels[c.status]||c.status)}</td><td>${esc(c.latest?.actual||'未执行')}</td><td>${entry?link(file,path.join(store.ROOT,entry.file),'查看执行过程'):'无对应执行过程'}</td></tr>`;}).join('')}</table></details>`).join(''):'<p>尚无可核对的当前总报告；请查看各轮原始结果。历史过程缺失不会补记为通过。</p>';
  writeDocument(path.join(path.dirname(file),'summary.json'),{status:currents.length?'REGISTERED_SCOPES':'CURRENT_REPORT_UNAVAILABLE',groups:currents,source_gaps:gaps.length,runs:runs.map(r=>({run_id:r.run_id,counts:r.summary?.counts,outcome:r.summary?.outcome})),updated_at:currents[0]?.updated_at || runs[0]?.updated_at || null});
  atomicWrite(path.join(path.dirname(file),'report.md'),`# ${item.title}\n\n${currents.length?currents.map(c=>c.group+'：'+countsText(c.counts)).join('\n\n'):'当前需求结论尚未确认，请查看历次执行。'}\n\n历史来源待核实：${gaps.length} 轮。\n\n[交互报告及异常明细](index.html)\n\n`+runs.map(r=>`- ${r.run_id}：${r.summary?.outcome}；${countsText(r.summary?.counts)}`).join('\n'));
  const unavailable=Object.entries(store.registry().runs).filter(([id,f])=>path.join(store.ROOT,f).startsWith(dir+path.sep)&&!runs.some(r=>r.run_id===id));
  const body=`<section><p>需求：${esc(item.key)}</p><p>来源：${esc(item.url||'历史来源待核实')}</p><p>${link(file,path.join(dir,'03-cases','index.html'),'查看用例清单与历史版本')}</p>${currentBody}</section><h2>历次执行</h2>${runs.map(r=>`<section>${link(file,path.join(path.dirname(r.file),'index.html'),r.run_id)} · ${esc(r.created_at)} · ${esc(labels[r.summary?.outcome]||r.summary?.outcome)}<p>${esc(countsText(r.summary?.counts))}</p></section>`).join('') || '<p>尚无可核对的框架执行报告；原始人工执行材料见下方文件清单。</p>'}${unavailable.map(([id,f])=>`<section><b>报告待核实：${esc(id)}</b><p>${link(file,path.join(store.ROOT,f),'原始执行记录')} · ${link(file,path.join(path.dirname(path.join(store.ROOT,f)),'report.md'),'历史报告')}</p></section>`).join('')}<h2>需求材料与历史文件</h2>${fileList(dir,file)}`;
  const toolsIndex=path.join(dir,'02-analysis','tool-calls','index.html');
  const toolSection=fs.existsSync(toolsIndex)?`<section><h2>独立工具调用</h2><p>${link(file,toolsIndex,'按任务、用例和步骤查看工具执行过程')}</p><p>工具执行状态不计为业务验收通过。</p></section>`:'';
  atomicWrite(file,page(item.title,toolSection+body));atomicWrite(path.join(dir,'index.html'),page(item.title,`<p>${link(path.join(dir,'index.html'),file,'打开当前报告和全部历史材料')}</p>`));
  atomicWrite(path.join(dir,'README.md'),`# ${item.title}\n\n需求：${item.key}\n\n[当前报告](05-report/index.html)\n\n来源：${item.url||'待核实'}\n`);
  writeDocument(path.join(dir,'manifest.json'),{...item,
    tasks:Object.entries(store.registry().tasks).filter(([,f])=>f.startsWith(item.directory+'/')).map(([task_id,file])=>({task_id,file})),
    runs:runs.map(r=>({run_id:r.run_id,summary:store.rel(r.file)})),
    historical_paths:store.registry().moves.filter(m=>m.to.startsWith(item.directory+'/'))});
  rebuildIndex();
}
function fileList(dir,from) {
  const files=[];function walk(d){for(const e of fs.readdirSync(d,{withFileTypes:true})){if(e.name==='04-runs'||e.isSymbolicLink())continue;const f=path.join(d,e.name);if(e.name==='05-report'){const h=path.join(f,'history');if(fs.existsSync(h))walk(h);continue;}if(e.isDirectory())walk(f);else if(!['index.html','manifest.json','.case-index.json'].includes(e.name)&&!e.name.endsWith('.json.html'))files.push(f);}}walk(dir);
  return `<details><summary>展开 ${files.length} 个文件</summary><ul>${files.map(f=>`<li>${link(from,f,path.relative(dir,f))}</li>`).join('')}</ul></details>`;
}
function rebuildCases(item) {
  const dir=path.join(store.ROOT,item.directory,'03-cases'),file=path.join(dir,'index.html'),cache=path.join(dir,'.case-index.json');fs.mkdirSync(dir,{recursive:true});
  const sources=[];function walk(d){for(const e of fs.readdirSync(d,{withFileTypes:true})){if(e.isSymbolicLink())continue;const f=path.join(d,e.name);if(e.isDirectory())walk(f);else if(e.name.endsWith('.json')&&e.name!=='.case-index.json')sources.push(f);}}walk(dir);
  const signature=JSON.stringify(sources.map(f=>[f,fs.statSync(f).mtimeMs,fs.statSync(f).size]));
  if(fs.existsSync(cache)&&fs.readFileSync(cache,'utf8')===signature&&fs.existsSync(file))return;
  const versions=[];
  for(const source of sources) {
    let value;try{value=JSON.parse(fs.readFileSync(source,'utf8'));}catch{continue;}if(!Array.isArray(value.cases))continue;
    const target=source+'.html';
    atomicWrite(target,page(value.title || path.basename(source),`<p>原始版本：${esc(path.relative(dir,source))}；${value.cases.length} 条用例</p><p>${link(target,source,'原始用例文件')}</p>${filters()}<table><tr><th>用例</th><th>前置条件</th><th>测试步骤</th><th>预期</th></tr>${value.cases.map(c=>`<tr data-status=""><td>${esc(c.case_id||c.id)}<br>${esc(c.title)}</td><td>${esc(c.preconditions)}</td><td>${esc(c.steps)}</td><td>${esc(c.expected)}</td></tr>`).join('')}</table>`));
    versions.push({source:store.rel(source),file:target,title:value.title || path.basename(source),count:value.cases.length});
  }
  atomicWrite(file,page(item.title+'：用例版本',`<p>历史版本与绑定版本分别保留。相同用例ID在不同版本中不合并计数。</p><table><tr><th>版本 / 来源</th><th>用例数</th><th>清单</th></tr>${versions.map(v=>`<tr><td>${esc(path.relative(dir,path.join(store.ROOT,v.source)))}</td><td>${v.count}</td><td>${link(file,v.file,v.title)}</td></tr>`).join('')}</table>`));
  atomicWrite(cache,signature);
}
function rebuildIndex() {
  fs.mkdirSync(store.OUTPUT,{recursive:true});const file=path.join(store.OUTPUT,'index.html'),items=Object.values(store.registry().requirements);
  atomicWrite(file,page('测试需求与报告',`<p>按需求归档；单轮执行结果不代表完整需求验收。以下时间均为上海时间。</p><input id="q" placeholder="搜索需求名称或编号" oninput="filter()"><table class="overview"><tr><th>需求</th><th>编号</th><th>当前记录</th><th>更新时间</th><th>入口</th></tr>${items.map(i=>{const summaryFile=path.join(store.ROOT,i.directory,'05-report','summary.json'),s=fs.existsSync(summaryFile)?JSON.parse(fs.readFileSync(summaryFile,'utf8')):{},latest=s.runs?.[0];return `<tr data-status=""><td>${esc(i.title)}</td><td>${esc(i.key)}</td><td>${s.groups?.length===1?esc(countsText(s.groups[0].counts)):s.groups?.length?s.groups.length+' 个已登记范围':latest?'最近一轮：'+esc(labels[latest.outcome]||latest.outcome)+'<br>'+esc(countsText(latest.counts)):'仅有历史材料'}${s.source_gaps?'<br>历史来源待核实 '+s.source_gaps+' 轮':''}</td><td>${esc(s.updated_at?displayTime(s.updated_at):'未执行或未记录')}</td><td>${link(file,path.join(store.ROOT,i.directory,'05-report','index.html'),'打开报告')}</td></tr>`;}).join('')}</table>`));
  writeDocument(path.join(store.OUTPUT,'index.json'),items);
}
module.exports={step,attemptDir,renderAttempt,renderRun,rebuildRequirement,rebuildIndex,esc,page,link,clean};
