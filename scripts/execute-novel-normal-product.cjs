const path=require('node:path');
const {readDocument,writeDocument,sha256File}=require('../tools/common');
const {createTestTask}=require('../tools/test-task-state');
const {createRun}=require('../tools/run-state');
const {executeRun}=require('../tools/playwright-runner');
const root='.test-workbench/experiments/client-paid-novel/core-26-20261016';
(async()=>{
 const ref=readDocument(root+'/core-ui-repair-run-reference.json');
 const source=readDocument(ref.source);
 const test=source.cases.find(c=>c.case_id==='NOVEL-V4-MEDIA-PRODUCT-NORMAL');
 const state=readDocument('.test-workbench/experiments/client-paid-novel/stable-budget-20261016/lower-off/state.json');
 const batch=state.submit_response.data.results[0].batchId;
 const project=state.projects.find(p=>p.mediaProjectId);
 const expected={book_id:'41000003649',book_name:'昨日霜雪今日春',product_mode:1,batch_id:batch,media_project_id:project.mediaProjectId,product_id:project.productId,source:'既有创建前冻结的剧及常规商品模式；商品ID仅用于定位，独立核对商品记录的剧ID及名称',reuse_existing:true};
 if(!expected.product_id)throw Error('PRODUCT_ID_MISSING');
 writeDocument(root+'/normal-product-recheck-expected.json',expected);
 test.title='常规商品库：创建商品对应所选剧';
 test.expected='实际创建商品的剧ID及商品名称与所选剧一致，且对应巨量项目使用该商品。';
 test.actions=[
 {action:'db-query',sql:'SELECT p.batch_id,p.book_id,p.product_id,d.book_id AS product_book_id,d.product_name FROM ad_tt_uni_project p JOIN ad_tt_dpa_ebp_product d ON d.product_id=p.product_id AND d.product_platform_id=p.product_platform_id WHERE p.batch_id=? AND p.media_project_id=?',params:[batch,expected.media_project_id],expect:{records:{keyColumns:['batch_id'],rows:[{batch_id:batch,book_id:expected.book_id,product_id:expected.product_id,product_book_id:expected.book_id,product_name:expected.book_name}]}}},
 {action:'goto',actor:'media',url:state.media_detail_url},
 {action:'expect-visible',actor:'media',selector:'input[type=number][value="300"]'},
 {action:'expect-text',actor:'media',selector:'body',text:'ID: '+expected.product_id},
 {action:'expect-text',actor:'media',selector:'body',text:expected.book_name},
 {action:'screenshot',actor:'media',fullPage:true}
 ];
 test.metadata.binding_scope=test.expected;
 test.metadata.verification.limitations=['复用已有批次ATS202610160005重新核验，没有新建广告；按用户要求本条仅核对创建商品是否对应所选剧。'];
 test.metadata.verification.bindings.forEach(b=>{b.assertion_indices=[0,3,4];b.review.reason=test.expected;});
 const stamp=Date.now(),file='cases/bound/client-paid-novel-normal-product-'+stamp+'.json';
 writeDocument(file,{...source,cases:[test]});
 const task=createTestTask({schema_version:1,test_task_id:'NOVEL-NORMAL-PRODUCT-'+stamp,title:test.title,status:'planned',case_source:{kind:'file',ref:file,revision:'sha256:'+sha256File(file)},selection:{mode:'ids',case_ids:[test.case_id]},environment_ref:root+'/environment.json',actors:{primary:{account_profile:'novel-test'},media:{account_profile:'novel-media'}},execution_policy:{default:'read-only',allowed:['db-read','multi-account'],forbidden:['direct-db-write','api-write']},data_refs:[]});
 const run=createRun({taskFile:task.file});
 writeDocument(root+'/normal-product-run-reference.json',{source:file,task:task.file,run:run.file});
 process.env.PLAYWRIGHT_STORAGE_STATE_PRIMARY=path.resolve('.test-workbench/auth/market-admin-novel-068.json');
 process.env.PLAYWRIGHT_STORAGE_STATE_MEDIA=path.resolve('.test-workbench/experiments/client-paid-novel/aigc-v4/media-auth.json');
 const result=await executeRun({runFile:run.file});
 require('../tools/run-report').writeRunReport(run.file);
 console.log(JSON.stringify({run:run.file,outcome:result.summary.outcome,counts:result.summary.counts,case_outcomes:result.summary.case_outcomes}));
})().catch(e=>{console.error(e.message);process.exitCode=1;});
