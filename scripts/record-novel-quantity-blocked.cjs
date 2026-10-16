const fs=require('node:fs'),path=require('node:path');
const{readDocument,writeDocument,sha256File}=require('../tools/common');
const root='.test-workbench/experiments/client-paid-novel/quantity-20261016';
const source='cases/generated/client-paid-novel-quantity-20261016.json';
const cases=readDocument(source).cases;
const at=new Date().toISOString();
const attempt='NOVEL-QTY-PREFLIGHT-'+Date.now();
const evidence={attempt_id:attempt,recorded_at:at,source,source_revision:'sha256:'+sha256File(source),checks:[
 {check:'浏览器访问内部后台入口',url:'http://192.168.0.215:12121/market-admin/',result:'TIMEOUT',timeout_ms:12000},
 {check:'带现有会话只读访问后台入口',url:'http://192.168.0.215:12121/market-admin/',result:'TIMEOUT',timeout_ms:30000},
 {check:'独立HTTP回查后台入口',url:'http://192.168.0.215:12121/market-admin/',result:'TIMEOUT',timeout_ms:15000},
 {check:'TCP端口可达性',ports:[80,12121],result:'CONNECTED',note:'端口建立连接不等于后台应用正常返回'},
 {check:'前端静态页面',url:'http://192.168.0.215/newdz/home',http_status:200,result:'STATIC_PAGE_AVAILABLE'},
 {check:'直接进入付费小说剧单',requested_route:'/newdz/byte-zhiqing-auto/booklist/clientvideostrategyot',actual_route:'/newdz/home',result:'BLOCKED',observed_text:'正在进入首页…',note:'未能进入发起广告页面，不能定位为数量业务缺陷'}
 ],screenshot:root+'/direct-page-preflight.png',screenshot_sha256:sha256File(root+'/direct-page-preflight.png'),submitted:false,created_batches:0,cleanup_executed:false,framework_changed:false};
writeDocument(root+'/preflight-'+attempt+'.json',evidence);
const report={attempt_id:attempt,recorded_at:at,total:cases.length,executed_business_cases:0,blocked:cases.length,passed:0,failed:0,case_source:source,preflight_evidence:root+'/preflight-'+attempt+'.json',cases:cases.map(c=>({case_id:c.case_id,title:c.title,status:'BLOCKED',stopped_at:'进入测试环境，尚未进入发起广告页面',reason:'内部后台HTTP请求连续超时，前端停留在进入首页阶段；未执行数量断言',actions_bound:false,submitted:false})),created_batches:0,cleanup_executed:false};
writeDocument(root+'/execution-'+attempt+'.json',report);
writeDocument(root+'/latest-execution.json',report);
const md=['# 客户端付费小说数量专项执行记录','',`执行前检查记录：${attempt}。共15条，0条完成业务执行，15条环境前置阻塞；没有数量校验失败或通过。`,'','校验什么：账号、抖音号、商品数量及叉乘／轮询方式对应的项目总数、两个默认值和账号取最大值。','停止在哪一步：进入测试环境，尚未加载发起广告页面。','为什么阻塞：后台入口HTTP多次超时，前端静态页面可访问但停留“正在进入首页…”。TCP端口可达，不能由此认定业务后台正常；也未定位为凭证或权限错误。','','本次未提交创建、未生成批次、未删除数据、未修改执行框架。由于无法加载页面，未完成数量动作绑定，不把预检计为15条已执行。','','| 用例 | 场景 | 状态 |','|---|---|---|',...report.cases.map(c=>'| '+c.case_id+' | '+c.title+' | 环境前置阻塞 |'),'','证据目录：'+root+'。前置检查JSON记录具体地址、超时和直接访问结果；截图仅说明进入首页状态，不能作为数量结果证据。','','环境恢复后：先完成页面字段、有效资产及分配方式绑定，再逐例冻结预期、提交一次、最多等待5分钟并关联媒体实际数量及截图。'];
fs.writeFileSync('docs/requirements/client-paid-novel-20261012/quantity-execution-20261016.md',md.join('\n')+'\n');
console.log(JSON.stringify({attempt,total:cases.length,blocked:cases.length,business_executed:0,submitted:false,record:root+'/execution-'+attempt+'.json'}));
