const fs=require('node:fs'),path=require('node:path');
const{readDocument,writeDocument,sha256File}=require('../tools/common');
const{chromium}=require('playwright');
const{createTestTask}=require('../tools/test-task-state');
const{createRun}=require('../tools/run-state');
const work='.test-workbench/experiments/top-drama/evidence-rerun-20261016';
fs.mkdirSync(work,{recursive:true});
const ids=['TOPDRAMA-MODULE','TOPDRAMA-FIELDS','TOPDRAMA-TOP-10'];
(async()=>{
 const original=readDocument('.test-workbench/runs/RUN-20261015042308-79c113/run.yaml');
 const oldTask=readDocument('.test-workbench/tasks/'+original.test_task_id+'/task.yaml');
 const current=readDocument('cases/bound/top-drama-1166882899001025662/current.json');
 const oldSource=readDocument(oldTask.case_source.ref);
 const cases=ids.map(id=>structuredClone((id==='TOPDRAMA-MODULE'?current:oldSource).cases.find(c=>c.case_id===id)));
 const stamp=Date.now(),source=work+'/cases-'+stamp+'.json';
 writeDocument(source,{schema_version:1,cases,metadata:current.metadata});
 writeDocument(work+'/expected-'+stamp+'.json',{cases:cases.map(c=>({case_id:c.case_id,expected:c.expected,scope:c.metadata.binding_scope,assertions:c.actions.filter(a=>a.action.startsWith('expect-')||a.action==='api-request')})),original_run:original.run_id});
 const task=createTestTask({...oldTask,test_task_id:'TOP-EVIDENCE-'+stamp,title:'TOP模块、字段及TOP10排名重新执行取证',case_source:{kind:'file',ref:source,revision:'sha256:'+sha256File(source)},selection:{mode:'ids',case_ids:ids}});
 const run=createRun({taskFile:task.file});
 writeDocument(work+'/reference.json',{source,task:task.file,run:run.file});
 const launch=chromium.launch.bind(chromium);
 chromium.launch=async options=>{
  const browser=await launch(options),newContext=browser.newContext.bind(browser);
  browser.newContext=async options=>{
   const context=await newContext({...options,viewport:{width:1600,height:1400}}),newPage=context.newPage.bind(context);
   context.newPage=async()=>{
    const page=await newPage(),capture=page.screenshot.bind(page);
    page.screenshot=async options=>{
     const card=page.locator('.monitor-board-page .top-drama-card');
     if(!await card.isVisible().catch(()=>false))return capture(options);
     await page.waitForFunction(()=>Array.from(document.querySelectorAll('.monitor-board-page .el-loading-mask')).every(e=>!e.getClientRects().length||getComputedStyle(e).visibility==='hidden'),null,{timeout:15000});
     await card.scrollIntoViewIfNeeded();
     const image=await card.screenshot({path:options.path,timeout:15000});
     const caseId=ids.find(id=>options.path.includes(path.sep+id+path.sep)||options.path.includes('/'+id+'/'));
     const record={run_id:run.run.run_id,case_id:caseId,file:options.path,sha256:sha256File(options.path),captured_at:new Date().toISOString(),url:page.url(),region:'.monitor-board-page .top-drama-card',table_text:await card.innerText(),filters:await page.locator('.monitor-board-page input:visible').evaluateAll(xs=>xs.map(x=>({placeholder:x.placeholder,value:x.value}))),expected_file:work+'/expected-'+stamp+'.json',source_revision:'sha256:'+sha256File(source)};
     fs.writeFileSync(options.path+'.trace.json',JSON.stringify(record,null,2));
     fs.appendFileSync(work+'/screenshots.jsonl',JSON.stringify(record)+'\n');
     return image;
    };
    return page;
   };
   return context;
  };
  return browser;
 };
 process.env.PLAYWRIGHT_STORAGE_STATE_PRIMARY=path.resolve('.test-workbench/auth/market-admin-novel-068.json');
 const result=await require('../tools/playwright-runner').executeRun({runFile:run.file});
 require('../tools/run-report').writeRunReport(run.file);
 console.log(JSON.stringify({run:run.file,summary:result.summary}));
})().catch(e=>{console.error(e.message);process.exitCode=1;});
