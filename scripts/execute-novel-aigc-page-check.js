// Uses existing framework; page observation is not the parent media acceptance.
const fs=require('fs');const path=require('path');const {atomicWrite,sha256File}=require('../tools/common');
const {createTestTask}=require('../tools/test-task-state');const{createRun}=require('../tools/run-state');const{executeRun}=require('../tools/playwright-runner');
const dir='.test-workbench/experiments/client-paid-novel/aigc-v4';const owned=JSON.parse(fs.readFileSync(dir+'/owned-assets.json'));
if(owned.templates.some(t=>t.deleted))throw Error('TEST_TEMPLATES_CLEANED: recreate isolated fixtures and rebind IDs before a new run');
const out='cases/bound/client-paid-novel-aigc-page.json';
const cases=owned.templates.map(t=>{
 const modal='.el-dialog:visible,.el-drawer:visible';const sw='.el-drawer:visible .el-switch:has(input[true-value="ON"])';
 return {case_id:'NOVEL-V4-AIGC-PAGE-MODE'+t.mode,title:'AIGC测试副本：商品模式'+t.mode+'的开关交互',preconditions:['独立测试模板'+t.id+'已保存ON；测试后取消未保存修改'],steps:['读取专用模板','核对已保存ON','切换OFF并核对','恢复ON并取消编辑'],expected:'对应商品模式显示正确，AIGC初始ON，可切换OFF及恢复ON；本例不验证媒体生效',actions:[
 {action:'goto',url:'https://qatmarket.dzods.cn/market-admin/'},
 {action:'goto-system',system:'dasheng',waitMs:2500},
 {action:'goto',url:'https://qatmarket.dzods.cn/newdz/home#/newdz/byte-zhiqing-auto/ad-config'},
 {action:'expect-visible',selector:'tr.el-table__row:has-text("'+t.name+'")'},
 {action:'click',selector:'tr.el-table__row:has-text("'+t.name+'") :text-is("编辑")'},
 {action:'expect-visible',selector:sw+'.is-checked'},
 {action:'click',selector:sw},
 {action:'expect-visible',selector:sw+':not(.is-checked)'},
 {action:'click',selector:sw},
 {action:'expect-visible',selector:sw+'.is-checked',screenshot:true},
 {action:'click',selector:'.el-drawer:visible :text-is("取消"),.el-dialog:visible :text-is("取消")'}
 ],metadata:{parent_case_id:'NOVEL-V4-MEDIA-AIGC',verification:{level:'observation',limitations:['只验证页面及已保存配置，不代表已创建媒体项目或AIGC实际生效']},template_id:t.id,product_mode:t.mode,target_system:'dasheng'}};
});
atomicWrite(out,JSON.stringify({schema_version:1,metadata:{parent_case_id:'NOVEL-V4-MEDIA-AIGC'},cases},null,2));
const env=dir+'/page-environment.json';fs.writeFileSync(env,JSON.stringify({baseURL:'https://qatmarket.dzods.cn/market-admin/',systems:{dasheng:{baseURL:'https://qatmarket.dzods.cn/newdz/home',entrySelector:'a.J_menuItem[href*="/newdz/"]'}}},null,2));
process.env.PLAYWRIGHT_STORAGE_STATE=path.resolve('.test-workbench/auth/market-admin-novel-068.json');
(async()=>{const task=createTestTask({schema_version:1,test_task_id:'NOVEL-AIGC-PAGE-'+Date.now(),title:'AIGC开关页面观察，不替代媒体结果验收',status:'planned',case_source:{kind:'file',ref:out,revision:'sha256:'+sha256File(out)},selection:{mode:'all',case_ids:[]},environment_ref:env,actors:{primary:{account_profile:'novel-test'}},execution_policy:{default:'read-only',allowed:['ui-write'],forbidden:['direct-db-write']},data_refs:[]});const run=createRun({taskFile:task.file,kind:'initial'});fs.writeFileSync(dir+'/page-run-reference.json',JSON.stringify({task:task.file,run:run.file},null,2));const result=await executeRun({runFile:run.file});console.log(JSON.stringify({run:run.file,summary:result.summary}));})().catch(e=>{console.error(e.message);process.exitCode=1;});
