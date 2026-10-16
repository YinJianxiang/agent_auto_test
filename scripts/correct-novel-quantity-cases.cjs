const fs=require('node:fs');
const{readDocument,writeDocument,sha256File}=require('../tools/common');
const{compileRequirementContract}=require('../tools/requirement-contract');
const dir='docs/requirements/client-paid-novel-20261012',doc=dir+'/quantity-rules-20261016.md';
const text=fs.readFileSync(doc,'utf8').split('\n');
const quote='账号有效数量经用户追加确认';
const rule={id:'NOVEL-QTY-USER-20261016',module:'发起广告数量',expected:'每行按账号、抖音号、商品的叉乘／轮询因子相乘；轮询因子为1；账号有效数max（绑定数，填写数）；抖音号和常规商品默认数为1。',preconditions:['独立冻结数量输入及选择方式'],inputs:['账号绑定数与输入数','抖音号和商品数量','各维度叉乘或轮询'],uncertainties:[],evidence_refs:[{file:doc,line:text.findIndex(l=>l.includes(quote))+1,quote}],review:{status:'confirmed',reviewer:'Codex',reason:'本轮用户明确说明并追加确认账号取最大值。'}};
const contract=compileRequirementContract({complete:true,scope:'用户本轮确认的数量公式及默认值，不含轮询分配顺序与非法输入规则',rules:[rule]});
const samples=[];
function add(id,title,input,expected,steps){samples.push({case_id:'NOVEL-QTY-'+id,title,module:'发起广告数量',preconditions:['选择允许本例数量配置的测试模式，绑定足够且授权有效的账户、抖音号和商品；冻结允许集合','本例数据：'+JSON.stringify(input)],steps:steps||['进入发起广告页面并录入本例数量及三种选择方式','提交前保存输入、有效数量、各因子和独立预期清单','提交一次，等待创建终态；最多5分钟，每15秒查询','按配置行关联内部与巨量项目，核对实际数量和归属；截图记录Run、Attempt、步骤及时间'],expected,actions:[],metadata:{test_part:'quantity',rule_ids:[rule.id],requirement_contract:contract,input,priority:'P0',binding_status:'unbound',execution_status:'not-executed',verification:{level:'business',bindings:[],limitations:['只确认数量公式，不指定轮询顺序、候选不足时分配或跨批次游标。']}}});}
for(const accountMode of ['叉乘','轮询'])for(const awemeMode of ['叉乘','轮询'])for(const productMode of ['叉乘','轮询']){
 const factors=[accountMode==='叉乘'?2:1,awemeMode==='叉乘'?3:1,productMode==='叉乘'?4:1],count=factors.reduce((a,b)=>a*b,1),id=[accountMode,awemeMode,productMode].map(x=>x==='叉乘'?'X':'R').join('');
 add(id,`账号${accountMode}／抖音号${awemeMode}／商品${productMode}`,{bound_accounts:2,input_accounts:1,effective_accounts:2,aweme_count:3,product_count:4,account_mode:accountMode,aweme_mode:awemeMode,product_mode:productMode,factors,expected_count:count},`账号有效数max(2,1)=2；数量${factors.join('×')}=${count}。本配置行实际生成${count}个对应项目；不以剧／平台／策略维度代替数量因子。`);
}
for(const [id,bound,typed]of [['BOUND-GREATER',3,1],['INPUT-GREATER',1,3],['EQUAL',2,2]]){const count=Math.max(bound,typed);add('ACCOUNT-'+id,'账号数量取最大值：绑定'+bound+'／填写'+typed,{bound_accounts:bound,input_accounts:typed,effective_accounts:count,aweme_count:1,product_count:1,account_mode:'叉乘',aweme_mode:'叉乘',product_mode:'叉乘',expected_count:count},`账号有效数为${count}，本行数量${count}×1×1=${count}；不取较小值或简单按绑定数计算。`);}
add('DEFAULT-AWEME','选择账户信息后抖音号数量默认1',{bound_accounts:2,input_accounts:1},'选择账户信息后抖音号数量默认显示1；不得按所有已绑定抖音号数量推导默认值。',['打开发起广告页面并选择账户信息','截图记录抖音号数量默认值，不预先填1掩盖默认逻辑']);
add('DEFAULT-PRODUCT','常规商品库商品数量默认1',{product_library_mode:'常规商品库'},'选择常规商品库后商品数量默认显示1；不按库内商品总数参与默认数量计算。',['打开发起广告页面，选择常规商品库','截图记录商品数量默认值，不预先填1掩盖默认逻辑']);
add('MODE-SWITCH','保持数量不变，切换叉乘轮询重算',{effective_accounts:2,aweme_count:3,product_count:4},'全叉乘预期24；只把抖音号改轮询后预期8；全部改轮询后预期1。每次独立冻结配置与预期，旧预期不沿用。',['设置三个有效数量2／3／4，三维均叉乘','改抖音号为轮询','再改账号及商品为轮询','分别以独立批次核对24、8、1；不混用前次结果']);
add('MULTI-ROW','逐配置行计算后合计',{rows:[{factors:[2,3,4],expected_count:24},{factors:[2,1,4],expected_count:8}],expected_count:32},'两行分别24与8，批次合计32；逐行项目集合对应，不以两行直接推导两个项目。');
writeDocument('cases/generated/client-paid-novel-quantity-20261016.json',{schema_version:1,title:'客户端付费小说：发起广告数量规则专项',metadata:{source_document:doc,source_revision:'sha256:'+sha256File(doc),requirement_contract:contract},cases:samples});
const source=readDocument('cases/generated/client-paid-novel-v4.json');
const core=source.cases.filter(c=>['creation','media'].includes(c.metadata.test_part)).map(c=>structuredClone(c));
for(const c of core){
 if(['NOVEL-V4-CREATION-ANDROID-MAIN','NOVEL-V4-CREATION-MULTI-COMBINATION','NOVEL-V4-CREATION-RECORD-CONSISTENCY','NOVEL-V4-MEDIA-COUNT-HIERARCHY'].includes(c.case_id)){
  c.title=c.case_id.endsWith('COUNT-HIERARCHY')?'按发起页面数量因子核对项目数及层级':c.title;
  c.steps=['冻结每配置行账号绑定数与填写数、抖音号及商品数量、三种叉乘／轮询方式','账号有效数取max；逐因子相乘得到每行数量，再求批次总数','发起创建并等待终态；按行、账户和媒体项目ID核对漏建、多建、错配','独立核对无广告层级，不用该层级要求推导总数量'];
  c.expected='每行项目数按账号、抖音号、商品叉乘／轮询因子计算并逐行相加；默认抖音号及常规商品数为1；数量、账户和媒体项目关联符合冻结预期。';
  c.metadata.rule_ids=[rule.id];c.metadata.requirement_contract=contract;c.metadata.evidence_refs=rule.evidence_refs;c.metadata.verification={level:'business',bindings:[],limitations:['待根据更正规则重新准备配置、绑定和执行；不继承旧数量结果。']};
  c.metadata.quantity_scenarios=samples.map(s=>s.case_id);c.metadata.quantity_correction_source=doc;
 }
}
writeDocument('cases/generated/client-paid-novel-core26-v5.json',{schema_version:1,title:'客户端付费小说核心26条：数量规则更正V5',metadata:{version:5,supersedes_quantity_expectations:'client-paid-novel-v4.json',quantity_source:doc,generated_at:new Date().toISOString(),bound:0,executed:0},cases:core});
const md=['# 发起广告数量专项用例','',`${samples.length}条设计，未绑定、未执行。取代旧“剧×平台×竞价策略”的数量推导。`,'','| 用例 | 场景 | 预期 |','|---|---|---|',...samples.map(c=>'| '+c.case_id+' | '+c.title+' | '+c.expected+' |'),'','[确认规则](quantity-rules-20261016.md)。核心26条数量修正版：[V5](../../../cases/generated/client-paid-novel-core26-v5.json)。历史V4、Run和截图保留，不作为新数量规则的已验证证据。'];
fs.writeFileSync(dir+'/quantity-test-cases-20261016.md',md.join('\n')+'\n');
console.log(JSON.stringify({quantity_cases:samples.length,core_cases:core.length,bound:0,executed:0}));
