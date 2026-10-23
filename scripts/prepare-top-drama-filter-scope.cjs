const fs=require('fs');
const dir='docs/requirements/top-drama-1166882899001025662';
fs.writeFileSync(dir+'/filter-scope-decision.md','# 筛选验收规则\n\n用户确认：所有默认都是全部。\n日期：区间筛选，包括起止时间。\n业务线：支持多选，多选为合集。\n广告形式：支持多选，合集。\n投放方式：只支持单选。\n剧ID：输入对应ID，调用接口查询。\n投放部门：直接筛选部门，多选合集。\n负责人：匹配agent_user_name，多选合集。\n\n仅更新这七条筛选用例；不修改其他用例及通用执行流程。日期默认全部与当前日期控件默认值一并记录，跨日区间必须保留两端。\n');
let s=fs.readFileSync('scripts/update-top-drama-effectiveness-scope.js','utf8');
s=s.replace("const ids=['TOPDRAMA-EFFECTIVENESS'];","const ids=['DATE','BUSINESS','AD-FORMAT','DELIVERY','DRAMA','DEPARTMENT','OWNER'].map(x=>'TOPDRAMA-FILTER-'+x).filter(id=>!process.argv.includes('--pending-only')||['TOPDRAMA-FILTER-BUSINESS','TOPDRAMA-FILTER-OWNER'].includes(id));");
const start=s.indexOf('const cases=ids.map'),end=s.indexOf('const origin=results.details');
s=s.slice(0,start)+`const cases=ids.map(id=>structuredClone(current.cases.find(c=>c.case_id===id)));
const decisions={DATE:'默认全部；日期按区间筛选，包含起止时间',BUSINESS:'默认全部；业务线多选取合集','AD-FORMAT':'默认全部；广告形式多选取合集',DELIVERY:'默认全部；投放方式只支持单选',DRAMA:'默认全部；输入对应剧ID，调用接口查询',DEPARTMENT:'默认全部；直接按所选部门筛选，多选取合集',OWNER:'默认全部；负责人匹配agent_user_name，多选取合集'};
const rules=cases.map(c=>{const r=c.metadata.requirement_contract.rules.find(r=>r.id===c.metadata.rule_ids[0]);return{id:r.id,module:c.module,expected:decisions[c.case_id.slice(16)],preconditions:r.preconditions,inputs:r.inputs,uncertainties:[],evidence_refs:[...r.evidence_refs,{file:dir+'/filter-scope-decision.md',line:3,quote:'用户确认：所有默认都是全部。'}],review:{status:'confirmed',reviewer:'Codex',reason:'用户明确筛选规则，按规则验证实际界面及独立报表样本'}};});
const contract=compileRequirementContract({complete:false,scope:'仅七条筛选用例，按用户确认规则验收',rules});
`+s.slice(end);
const pos=s.indexOf("const frozen='cases/bound");
s=s.slice(0,pos)+`
const page=readDocument('.test-workbench/experiments/top-drama/page.json'),dict=page.calls.find(c=>c.path.endsWith('/2108')).data.data;
const owners=dict.agentUserNameList.slice(0,3),departments=dict.deptLeaderList.slice(0,3),plines=['xmtplay','cpsvideomf','cpsdy','cpsdyfree'];
const daily=oldTask.data_fixtures[0].rows.filter(r=>r.cdate==='2026-10-01');daily.forEach((r,i)=>{r.agent_user_name=owners[i%3];r.dept_leader=departments[i%3].code;});
const table='.monitor-board-page .top-drama-card .el-table:visible',close={action:'click',selector:'.monitor-board-page .filter-section-title'};
const select=(placeholder,labels)=>[{action:'press',selector:'input[placeholder="'+placeholder+'"]:visible',key:'ArrowDown'},...labels.map(label=>({action:'click',selector:{role:'option',name:label,exact:true}})),close];
const date=(end='2026-10-01')=>({action:'set-date-range',mode:'calendar',value:['2026-10-01',end],selector:{start_css:'.monitor-board-page input[placeholder="开始日期"]:visible',end_css:'.monitor-board-page input[placeholder="结束日期"]:visible'}});
const search=[{action:'click',selector:'.monitor-board-page button:has-text("查询")',response_path_suffix:'/adminNew/api/2122',request_fields:['date','compareDate','plineFormList','adFormList','deliveryWayList','deptLeaderList','agentUserName','bookIdList']},{action:'expect-count',selector:'.monitor-board-page .el-loading-mask:visible',value:0,timeout:15000}];
const expected=rs=>rs.slice(0,10).map(r=>({bookId:r.book_id,consume:r.consume}));
const api=(c,filters,rows)=>{const a=structuredClone(c.actions.find(a=>a.action==='api-request'));Object.assign(a.json,{date:'2026-10-01',compareDate:'2026-09-30',plineFormList:plines,deptLeaderList:[],agentUserName:'',adFormList:[],deliveryWayList:[],bookIdList:[]},filters);a.expect.records.rows=rows;return a;};
const ui=rows=>({action:'expect-table-records',selector:table,adapter:'element-ui',keyColumns:['短剧id'],records:rows.map(r=>({'短剧id':r.bookId,'总消耗':r.consume}))});
for(const c of cases){const key=c.case_id.slice(16),boot=c.actions.slice(0,5);let steps=[],filters={},rows=expected(daily),placeholder;
 if(key==='DATE'){steps=[date('2026-10-02'),{action:'expect-value',selector:'.monitor-board-page input[placeholder="开始日期"]:visible',value:'2026-10-01'},{action:'expect-value',selector:'.monitor-board-page input[placeholder="结束日期"]:visible',value:'2026-10-02'},...search,ui(daily.slice(0,10).map(r=>({bookId:r.book_id,consume:r.consume+oldTask.data_fixtures[0].rows.filter(x=>x.cdate==='2026-10-02'&&x.book_id===r.book_id).reduce((sum,x)=>sum+x.consume,0)})))];}
 if(key==='BUSINESS'){placeholder='';filters={plineFormList:plines.slice(0,2)};rows=expected(daily.filter(r=>filters.plineFormList.includes(r.pline_form)));const selectBox='.monitor-board-page .filter-item:has(.el-form-item__label:text-is("业务线")) .el-select';steps=[date(),...search,ui(expected(daily)),{action:'press',selector:selectBox+' input',key:'ArrowDown'},...plines.slice(2).map(code=>({action:'click',selector:{role:'option',name:dict.plineFormList.find(x=>x.code===code).name,exact:true}})),close,...search,ui(rows),api(c,filters,rows)];}
 if(key==='AD-FORMAT'){placeholder='请选择广告形式';filters={adFormList:['R1','智擎版']};rows=expected(daily.filter(r=>filters.adFormList.includes(r.ad_form)));steps=[date(),...select(placeholder,['常规广告','智擎版广告']),...search,ui(rows),api(c,filters,rows)];}
 if(key==='DELIVERY'){placeholder='请选择投放方式';filters={deliveryWayList:['自动订阅']};rows=expected(daily.filter(r=>r.delivery_way==='自动订阅'));steps=[date(),...select(placeholder,['常规投放','自动订阅']),...search,ui(rows),api(c,filters,rows)];}
 if(key==='DRAMA'){placeholder='请输入剧ID或名称';filters={bookIdList:[daily[0].book_id]};rows=expected(daily.slice(0,1));steps=[date(),{action:'remote-select',selector:'input[placeholder="'+placeholder+'"]:visible',search:daily[0].book_id,option:daily[0].book_id},...search,ui(rows),api(c,filters,rows)];}
 if(key==='DEPARTMENT'){placeholder='请选择投放部门';filters={deptLeaderList:departments.slice(0,2).map(x=>x.code)};rows=expected(daily.filter(r=>filters.deptLeaderList.includes(r.dept_leader)));steps=[date(),...select(placeholder,departments.slice(0,2).map(x=>x.name)),...search,ui(rows),api(c,filters,rows)];}
 if(key==='OWNER'){placeholder='请选择负责人';filters={agentUserName:owners.slice(0,2).join(',')};rows=expected(daily.filter(r=>owners.slice(0,2).includes(r.agent_user_name)));steps=[date(),...select(placeholder,owners.slice(0,2)),...search,ui(rows),api(c,filters,rows)];}
 const defaults=placeholder?[{action:'expect-value',selector:'input[placeholder="'+placeholder+'"]:visible',value:''}]:[];
 c.actions=[...boot,...defaults,...steps,{action:'screenshot'}];c.expected=decisions[key];if(!c.expected)throw Error('Missing decision '+key);c.steps=['核对默认全部','按用户确认的筛选规则操作界面','与独立样本核对结果及合集排除范围'];c.metadata.requirement_contract=contract;c.metadata.plan_status='ready';c.metadata.binding_scope=c.expected+'；实际UI与接口核对独立样本';c.metadata.scope_decision=dir+'/filter-scope-decision.md';c.metadata.requirement_evidence.expected=c.expected;
 c.metadata.verification={level:'business',bindings:[{rule_id:c.metadata.rule_ids[0],kind:'positive',assertion_indices:c.actions.flatMap((a,i)=>i>=5&&(a.action.startsWith('expect-')||a.action==='api-request')?[i]:[]),oracle:{kind:'fixture',description:'独立样本、用户确认规则及选择前后排除集合',rule_ids:c.metadata.rule_ids},review:{reviewer:'Codex',reason:'按明确规则断言日期两端或单选/多选合集与结果'}}]};
}
`+s.slice(pos);
s=s.replaceAll('effectiveness-scope','filter-scope').replaceAll('EFFECTIVENESS-SCOPE','FILTER-SCOPE').replaceAll('新建有效率仅按报表计算复核','七条筛选按用户确认规则复核').replaceAll('报表新建数10、有效数3对应有效率30%，计算检查通过','按用户确认的筛选规则检查通过').replaceAll('other_cases_unchanged:43','other_cases_unchanged:37').replace('actions_and_fixture_recipe_unchanged:true','filter_rules_confirmed:true');
s=s.replace('新建有效率单条范围更新：仅验证报表3/10=30%，上游数据来源不在范围，不再作为待确认项。其余43条与流程未修改。','七条筛选规则已按用户确认更新并重新执行，不再将默认值、多选规则列为待确认；其余37条与流程未修改。');
// Keep previously skipped AI reports explicit without changing generic reporting.
s=s.replace("writeDocument(dir+'/report-location.json'",`for(const name of fs.readdirSync(output+'/results').filter(n=>n.endsWith('-result.json'))){const r=readDocument(output+'/results/'+name);if(r.name.startsWith('TOPDRAMA-AI-')){r.statusDetails.message='测试环境不能使用AI功能，按用户要求跳过，不执行';r.description=r.statusDetails.message;r.labels=r.labels.map(l=>['subSuite','tag'].includes(l.name)?{...l,value:'测试环境不能使用，跳过'}:l);writeDocument(output+'/results/'+name,r);}}writeDocument(dir+'/report-location.json'`);
fs.writeFileSync('scripts/update-top-drama-filter-scope.js',s);




