'use strict';
const fs=require('fs'),path=require('path');const{readDocument,writeDocument,sha256File}=require('../tools/common');
const dir='docs/requirements/top-drama-1166882899001025662',current=readDocument('cases/bound/top-drama-1166882899001025662/current.json'),results=readDocument(dir+'/execution-results.json');
const four='新媒体短剧、新媒体免费短剧、头条端原生付费、头条端原生免费';
const defs=[
 ['ALL','拥有全部业务线权限，页面只展示四条短剧业务线',['账号拥有全部业务线权限，含页面外业务线','页面业务线范围为：'+four],['登录该账号，进入盯盘管理者页面','展开业务线筛选，检查选项与默认值','选择单日并查询，核对TOP结果与六项指标'],'可选业务线恰为页面四条短剧业务线，默认全部指这四条；不混入页面外业务线数据'],
 ['SUBSET','只有部分短剧业务线权限，默认全部仅指授权子集',['账号仅获新媒体短剧、头条端原生付费权限','同日同时准备四条短剧业务线的报表样本'],['登录账号，展开业务线筛选','不修改默认业务线，查询当天','分别选择授权业务线，再多选两条查询'],'选项仅有授权两条，默认全部只汇总这两条；未授权业务线不展示，结果及六项指标不含其数据'],
 ['OUTSIDE','账号权限包含页面外业务线，取交集展示',['账号获新媒体短剧和小说业务线权限','页面仍固定为四条短剧业务线'],['登录账号，查看业务线选项','使用默认全部查询当天','核对短剧集合和指标'],'只显示新媒体短剧；小说不出现在本页选项、请求正常选择和TOP计算中；不能把账号全部业务线直接展示到本页'],
 ['NONE','账号权限与页面四条业务线无交集',['账号仅有小说等页面外业务线权限','四条短剧业务线均有可辨识的背景报表数据'],['登录账号并进入页面','检查业务线筛选与默认查询','清空或保持空选择后再次查询'],'不展示未授权短剧数据；不得将无授权交集的空业务线列表当作全量查询；具体无权限/空态样式沿用现有页面规范'],
 ['TAMPER','修改查询参数不能获取未授权业务线数据',['账号仅有新媒体短剧权限','准备头条端原生付费的独立短剧及高消耗样本'],['使用该账号有效登录态查询授权业务线作为对照','将业务线请求参数改为未授权业务线','分别传授权与未授权混合列表、空列表、页面外业务线再次查询'],'未授权记录及其收入、消耗和计数不可返回；可以拒绝请求或按权限过滤，但不能因信任前端参数而越权。此条为权限交集要求派生的接口防绕过补测'],
 ['SWITCH','切换账号后权限选项和旧数据不串用',['账号A仅有新媒体短剧权限，账号B仅有头条端原生付费权限','两账号对应样本的短剧和指标明显不同'],['账号A查询并记录页面结果','退出A并登录B，再进入相同页面','检查缓存选项、默认值、首次查询和返回结果'],'B只能看到B权限与本页四业务线的交集，不沿用A的可选项、已选值、短剧或指标'],
 ['METRICS','同一短剧跨授权与未授权业务线时，只汇总授权数据',['账号仅有新媒体短剧权限','同日剧A：授权线消耗100收入20，在投1、新建10有效2、账户X；未授权线消耗900收入450，在投9、新建90有效45、账户Y','另造只在未授权线的高消耗剧B，以及授权线消耗400的剧C'],['以该账号默认全部查询当天','核对A的全部显示指标及A/C排名','检查未授权独有剧B完全不出现'],'A消耗100、ROI20%、在投1、账户1、新建10、有效率20%；不能显示混入未授权线后的消耗1000或ROI47%；C排在A前，B不出现']
];
const permissionCases=defs.map(([key,title,preconditions,steps,expected])=>({case_id:'TOPDRAMA-AUTH-'+key,module:'业务线权限交集（新增）',title,preconditions,steps,expected,actions:[],priority:'P1',metadata:{requirement_id:'1166882899001025662',requirement_source:'用户补充第3点截图',rule:'页面可选业务线=账号授权业务线∩页面四条短剧业务线',plan_status:'draft',binding_status:'unbound',execution_status:'NOT_RUN',execution_assessment:{status:'not-run',reason:'新增设计，未绑定或执行；需要对应差异权限账号及隔离样本'}}}));
writeDocument(dir+'/permission-intersection-cases.json',{schema_version:1,title:'业务线权限交集补充测试用例',requirement:'用户补充第3点：业务线权限取用户权限和页面四条业务线的交集',cases:permissionCases});
fs.writeFileSync(dir+'/permission-intersection-decision.md','# 第3点业务线权限交集补充\n\n用户要求：加上第三点，业务线权限是账号自己的权限与页面四个业务线权限的交集。\n\n页面范围：'+four+'。默认全部仅指可授权交集，不能默认扩大为四条或账号其他业务线。新增7条设计，尚未绑定执行；不改变现有49条用例与执行结果。\n');
const statusLabels={passed:'通过',partial:'部分验证',failed:'失败',error:'执行错误',blocked:'跳过/阻塞'};
const all=current.cases.map(c=>{const d=results.details.find(d=>d.case_id===c.case_id);return{...c,export_status:statusLabels[d.status]||d.status,export_reason:d.reason,export_run:d.run_file};}).concat(permissionCases.map(c=>({...c,export_status:'新增未执行',export_reason:c.metadata.execution_assessment.reason})));
const output='artifacts/top-drama-test-cases-20261015';fs.mkdirSync(output,{recursive:true});
writeDocument(output+'/cases.json',{title:'盯盘管理者TOP短剧测试用例',existing:current.cases.length,added:permissionCases.length,total:all.length,existing_counts:results.counts,source_revision:'sha256:'+sha256File('cases/bound/top-drama-1166882899001025662/current.json'),cases:all});
const groups=new Map();for(const c of all){if(!groups.has(c.module))groups.set(c.module,[]);groups.get(c.module).push(c);}
const topic=(title,children=[])=>({title,children});
const caseTopic=c=>topic('['+c.export_status+'] '+c.case_id+'｜'+c.title,[topic('前置条件',c.preconditions.map(x=>topic(x))),topic('操作步骤',c.steps.map((x,i)=>topic((i+1)+'. '+x))),topic('预期结果',[topic(c.expected)]),topic('当前状态',[topic(c.export_status),topic(c.export_reason||'')]),...(c.metadata.binding_scope?[topic('验证范围',[topic(c.metadata.binding_scope)])]:[])]);
const ruleTopics=[topic('页面固定四业务线：'+four),topic('权限=账号授权业务线∩页面业务线；默认全部仅指交集'),topic('日期单日；投放方式支持多选'),topic('多选同项取合集，跨筛选项同时满足'),topic('同剧账户跨投放方式去重'),topic('以正文为准；上游来源不测；AI环境不可用跳过；抖音号数为二期')];
const tree={sheets:[{title:'全部测试用例（56条）',root:topic('盯盘管理者TOP短剧｜56条测试用例',[topic('范围与状态',[topic('已有49条：37通过、6部分验证、6跳过/阻塞'),topic('新增7条权限交集用例：未绑定、未执行'),...ruleTopics]),...Array.from(groups,([module,cases])=>topic(module+'（'+cases.length+'条）',cases.map(caseTopic)))])},{title:'第3点｜业务线权限交集',root:topic('业务线权限交集｜新增7条',[topic('验收规则',[ruleTopics[0],ruleTopics[1]]),...permissionCases.map(c=>caseTopic({...c,export_status:'新增未执行',export_reason:c.metadata.execution_assessment.reason}))])},{title:'执行状态汇总',root:topic('已有执行结果与新增设计分开记录',[...Object.entries(statusLabels).map(([status,label])=>topic(label+'（'+all.filter(c=>c.export_status===label).length+'条）',all.filter(c=>c.export_status===label).map(c=>topic(c.case_id+'｜'+c.title,[topic(c.export_reason||'')])))),topic('新增未执行（7条）',permissionCases.map(c=>topic(c.case_id+'｜'+c.title)))])}]};
writeDocument(output+'/mindmap-tree.json',tree);
let md='# 盯盘管理者TOP短剧测试用例\n\n已有49条（37通过、6部分验证、6跳过/阻塞），新增7条权限设计未执行，共56条。\n\n';for(const[module,cases]of groups){md+='## '+module+'\n\n';for(const c of cases){md+='### '+c.case_id+'｜'+c.title+'\n\n状态：'+c.export_status+'\n\n前置条件：\n\n'+c.preconditions.map(x=>'- '+x).join('\n')+'\n\n步骤：\n\n'+c.steps.map((x,i)=>(i+1)+'. '+x).join('\n')+'\n\n预期：'+c.expected+'\n\n当前说明：'+c.export_reason+'\n\n';}}
fs.writeFileSync(output+'/测试用例.md',md);console.log(JSON.stringify({output,existing:current.cases.length,added:permissionCases.length,total:all.length,modules:groups.size}));
