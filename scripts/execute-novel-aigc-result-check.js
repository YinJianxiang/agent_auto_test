// Bind the final creation acceptance to independently frozen ON expectations.
const fs=require('fs');const path=require('path');const {atomicWrite,readDocument,sha256File}=require('../tools/common');
const{createTestTask}=require('../tools/test-task-state');const{createRun}=require('../tools/run-state');const{executeRun}=require('../tools/playwright-runner');
const dir='.test-workbench/experiments/client-paid-novel/aigc-v4';const owned=JSON.parse(fs.readFileSync(dir+'/owned-assets.json'));
const generated=readDocument('cases/generated/client-paid-novel-v4.json');const parent=generated.cases.find(c=>c.case_id==='NOVEL-V4-MEDIA-AIGC');
const cases=owned.batches.filter(b=>b.submit_response?.data?.results?.length).map(b=>{
 const link=b.submit_response.data.results[0];
 const expected=JSON.parse(fs.readFileSync(dir+'/mode'+b.mode+'-frozen-expected.json'));
 return {...parent,case_id:parent.case_id+'-MODE'+b.mode,title:parent.title+'／商品模式'+b.mode,
  preconditions:['本次创建已发起，配置和独立预期在提交前冻结；该断言失败后仍已执行批次删除'],
  steps:['从本次创建批次读取实际项目配置与创建状态','按事先预期核对AIGC=ON且媒体项目创建成功，不使用实际状态回填预期'],
  expected:'对应批次AIGC=ON且存在成功创建的媒体项目；缺少媒体项目不能判通过',
  actions:[{action:'db-query',sql:"SELECT batch_id, account, JSON_UNQUOTE(JSON_EXTRACT(delivery_setting, '$.aigc_dynamic_creative_switch')) AS configured_aigc, CASE WHEN media_project_id IS NOT NULL AND media_project_id <> '' THEN 1 ELSE 0 END AS has_media_project FROM ad_tt_uni_project WHERE batch_id = ? AND account = ?",params:[link.batchId,expected.account],
   expect:{records:{keyColumns:['batch_id'],rows:[{batch_id:link.batchId,account:expected.account,configured_aigc:expected.aigc_dynamic_creative_switch,has_media_project:1}]}}}],
  metadata:{parent_case_id:parent.case_id,generated_type:'bound-business-verification',target_system:'dasheng',rule_ids:['R-053'],requirement_contract:generated.metadata.requirement_contract,
   frozen_expected:dir+'/mode'+b.mode+'-frozen-expected.json',batch_id:link.batchId,product_mode:b.mode,
   verification:{level:'business',bindings:[{rule_id:'R-053',kind:'positive',assertion_indices:[0],oracle:{kind:'requirement',rule_ids:['R-053'],description:'独立需求要求开启AIGC，创建前冻结ON预期；正常成功创建应有媒体项目，不能把当前错误或空项目当预期'},review:{reviewer:'Codex',reason:'按本次批次和独立账户关联，核对冻结开关值及媒体项目存在性'}}],limitations:['创建与媒体列表探查使用本地Playwright脚本；本Run仅执行最终接收断言，不能替代整条创建过程的框架证据','媒体字段实际生效仍需要成功创建后的巨量配置核验；目前媒体拒绝创建']},
   cleanup_evidence:dir+'/owned-assets.json'}};
});
const out='cases/bound/client-paid-novel-aigc-result.json';atomicWrite(out,JSON.stringify({schema_version:1,metadata:{requirement_contract:generated.metadata.requirement_contract,parent_case_id:parent.case_id},cases},null,2));
(async()=>{const task=createTestTask({schema_version:1,test_task_id:'NOVEL-AIGC-RESULT-'+Date.now(),title:'AIGC本次创建结果验收',status:'planned',case_source:{kind:'file',ref:out,revision:'sha256:'+sha256File(out)},selection:{mode:'all',case_ids:[]},environment_ref:'environments/top-drama-test.json',actors:{primary:{account_profile:'novel-test'}},execution_policy:{default:'read-only',allowed:['db-read'],forbidden:['direct-db-write','ui-write','api-write']},data_refs:[]});const run=createRun({taskFile:task.file,kind:'initial'});fs.writeFileSync(dir+'/result-run-reference.json',JSON.stringify({task:task.file,run:run.file},null,2));const result=await executeRun({runFile:run.file});console.log(JSON.stringify({run:run.file,summary:result.summary}));})().catch(e=>{console.error(e.message);process.exitCode=1;});
