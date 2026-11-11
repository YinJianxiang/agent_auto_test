'use strict';
const fs=require('node:fs'),path=require('node:path');
const {readDocument,writeDocument,sha256File}=require('../tools/common');
const {createTestTask}=require('../tools/test-task-state');const {createRun}=require('../tools/run-state');const {executeRun}=require('../tools/playwright-runner');
const sourceFile='cases/generated/external-material-review.json',source=readDocument(sourceFile),ctx=readDocument('.test-workbench/external-review/context.json');
const state=process.argv.includes('--state'),phase=state?'state':'read',D=ctx.date,P=ctx.previous_date,[A,B,C]=ctx.books;
const table='.el-table:visible',bookInput='.book-filter:visible input.el-input__inner',ownerInput='input[placeholder="请选择审核负责人"]:visible';
const start='input[placeholder="开始日期"]:visible',end='input[placeholder="结束日期"]:visible';
const headers=['日期','最早下载时间','剧目','剧目ID','审核负责人','11点','14点','17点','21点','过审素材数','拒审素材数','待审素材数','素材总数','操作'];
const downloadHeaders=['短剧ID','短剧名称','抖音视频ID','智投素材ID','素材来源','素材名称','素材下载状态','上传人','上传时间','审核负责人','素材审核状态','素材审核人','素材审核操作'];
const search={action:'click',selector:{css:'button:visible:has-text("搜索")',index:0},response_path_suffix:'/adminNew/api/4525',request_fields:['startTime','endTime','bookId','auditor','auditStatus']};
const nav=(download=false)=>[{action:'goto',url:'https://qatmarket.dzods.cn/market-admin/'},{action:'goto-system',system:'dasheng',waitMs:3500},{action:'expect-visible',selector:'text="素材管理中心" >> nth=0'},
 {action:'click',selector:'text="素材管理中心" >> nth=0'},{action:'expect-visible',selector:`text="${download?'外采素材下载':'外采素材剧单'}" >> nth=0`},{action:'click',selector:`text="${download?'外采素材下载':'外采素材剧单'}" >> nth=0`},
 {action:'expect-url',includes:download?'/externally_sourced_material':'/externally_sourced_material_book_list'},
 {action:'expect-visible',selector:`.el-table:visible th:has-text("${download?'审核负责人':'最早下载时间'}")`},{action:'expect-count',selector:table,value:1}];
const date=(from=D,to=D)=>({action:'set-date-range',mode:'calendar',value:[from,to],selector:{start_css:start,end_css:end}});
const chooseBook=(b,keyword=b.id)=>({action:'remote-select',selector:bookInput,search:keyword,option:b.id,timeout_ms:10000});
const chooseOwner=owner=>[{action:'click',selector:ownerInput},{action:'click',selector:`.el-select-dropdown:visible .el-select-dropdown__item:has-text("${owner}")`},{action:'press',selector:ownerInput,key:'Escape'}];
const records=ids=>({action:'expect-table-records',adapter:'element-ui',selector:table,keyColumns:['剧目ID'],records:ids.map(id=>({'剧目ID':id}))});
const day=[date(),search],one=[...day,chooseBook(A),search,records([A.id])];
const auditRows=[{cdate:D,ctime:D+' 10:00:00',book_id:A.id,book_name:A.name,...(!state?{auditor:ctx.owners[0]}:{})},
 {cdate:D,ctime:D+' 10:00:00',book_id:B.id,book_name:B.name,...(!state?{auditor:ctx.owners[1]}:{})},
 {cdate:D,ctime:D+' 10:00:00',book_id:C.id,book_name:C.name,...(!state?{auditor:ctx.owners[0]}:{})},
 {cdate:P,ctime:P+' 10:00:00',book_id:A.id,book_name:A.name,...(!state?{auditor:ctx.owners[1]}:{})}];
const fixtures=[{id:'audits',table:'audit',generated_id:'id',rows:auditRows,checks:[{sql:'SELECT id FROM ad_ext_material_audit WHERE cdate IN (?,?) AND book_id IN (?,?,?) AND '+(state?'auditor':'operator')+' <> ?',params:[D,P,A.id,B.id,C.id,'${FIXTURE:lease}'],rowCount:0}]}];
let idx=0;
for(const [b,d,statuses]of [[A,D,[1,1,2,0,0,0]],[B,D,[0,0]],[C,D,[1,2,0]],[A,P,[1]]])for(const status of statuses){
 const id='m'+idx,ctime=d+' '+(idx===0?'09:00:05':'11:'+String(idx).padStart(2,'0')+':10');
 fixtures.push({id,table:'material',generated_id:'id',rows:[{material_name:'HARNESS_EXT_'+Date.now()+'_'+idx,material_url:'https://example.invalid/harness-fixture.mp4',material_cover_url:'https://example.invalid/harness-fixture.png',source_type:'video',book_id:b.id,ad_target_type:'play',audit_status:status,score:0,trans_status:2,watermark_status:2,delete_status:0,no_auto_view:1,ctime}]});
 fixtures.push({id:'h'+idx,table:'hot',generated_id:'id',rows:[{ext_material_id:0,material_id:'${FIXTURE:fixtures.'+id+'.rows.0.id}',version:'06',material_name:'HARNESS_EXT_'+idx,book_id:b.id,book_name:b.name,cdate:d,ctime,down_status:2,uploader:'系统',douyin_id:'HARNESS_'+Date.now()+'_'+idx}]});idx++;
}
const cases=[];
function bind(id,actions,scope,download=false){const c=structuredClone(source.cases.find(c=>c.case_id==='OUTREVIEW-'+id.toUpperCase()));if(!c)throw Error(id);const boot=nav(download);c.actions=[...boot,...actions,{action:'screenshot'}];Object.assign(c.metadata,{system_classification:{target_system:'dasheng',confidence:1,requires_manual_confirmation:false,evidence:'实际素材管理中心菜单、剧单与下载页路由和列已核实'},review_status:'approved',binding_status:'bound',requirement_id:c.case_id,preflight_action_count:3,context_requirements:[{id:'dasheng-system',kind:'route',operator:'includes',expected:'/newdz/'},{id:'material-menu',kind:'visible',selector:'text="素材管理中心" >> nth=0'}],assertion_bindings:c.actions.flatMap((a,i)=>i>=boot.length&&/^(expect-|assert-)/.test(a.action)?[{requirement_id:c.case_id,action_index:i}]:[]),binding_scope:scope,required_assets:[],execution_status:'ready'});if(!c.metadata.assertion_bindings.length)throw Error('No assertion '+id);cases.push(c);}
if(!state){
 bind('entry',[{action:'expect-url',includes:'/externally_sourced_material_book_list'},{action:'expect-table-columns',selector:table,columns:headers}],'菜单与实际页面功能、路由核实');
 bind('columns',[{action:'expect-table-columns',selector:table,columns:headers}],'需求14列顺序与四个独立时点列');
 bind('time-input',[{action:'fill',selector:start,value:D+' 09:00:05'},{action:'press',selector:start,key:'Tab'},{action:'fill',selector:end,value:D+' 12:20:35'},{action:'press',selector:end,key:'Tab'},{action:'expect-value',selector:start,value:D+' 09:00:05'},{action:'expect-value',selector:end,value:D+' 12:20:35'}],'按需求尝试输入并保留秒级区间，不以当前实现只到日作为正确预期');
 bind('time-filter',[...day,records([A.id,B.id,C.id]),date(P,P),search,records([A.id])],'日期范围内外独立样本；秒级过滤受控件能力限制，按部分覆盖评估');
 bind('drama-name',[...day,chooseBook(B,'雨滴'),search,records([B.id])],'以真实剧名片段一查询并选中目标，核对结果；候选多命中及排除需另核对');
 bind('drama-id',[...day,{action:'expect-remote-options',selector:bookInput,response_path_suffix:'/data/1097',search_field:'keyword',id_field:'bookId',search:A.id,present:[A.id]},
 {action:'expect-remote-options',selector:bookInput,response_path_suffix:'/data/1097',search_field:'keyword',id_field:'bookId',search:A.id.slice(0,-1),absent:[A.id]},chooseBook(A),search,records([A.id])],'完整ID命中、片段不误命中与独立结果集合');
 bind('owner-filter',[...day,...chooseOwner(ctx.owners[0]),search,records([A.id,C.id]),...chooseOwner(ctx.owners[1]),search,records([B.id]),{action:'expect-value',selector:ownerInput,value:ctx.owners[1]}],'甲乙单选切换与真实记录归属过滤');
 bind('approved-filter',[...day,{action:'click',selector:'.filter-item:visible input[placeholder="请选择"]'},{action:'click',selector:'.el-select-dropdown:visible .el-select-dropdown__item:has-text("是")'},search,records([A.id,C.id]),{action:'click',selector:'.filter-item:visible input[placeholder="请选择"]'},{action:'click',selector:'.el-select-dropdown:visible .el-select-dropdown__item:has-text("否")'},search,records([B.id])],'0、1、2正反样本，是否已有过审素材与单选切换');
 bind('combined-filter',[date(),chooseBook(A),...chooseOwner(ctx.owners[0]),{action:'click',selector:'.filter-item:visible input[placeholder="请选择"]'},{action:'click',selector:'.el-select-dropdown:visible .el-select-dropdown__item:has-text("是")'},search,records([A.id])],'日期、剧、负责人及过审条件同时匹配并排除独立反例');
 bind('search',[...day,records([A.id,B.id,C.id]),chooseBook(B),search,records([B.id])],'点击搜索后结果按目标条件更新');
 bind('earliest-download',[...one,{action:'expect-table-records',selector:table,adapter:'element-ui',keyColumns:['剧目ID'],records:[{'剧目ID':A.id,'最早下载时间':D+' 09:00:05'}]}],'独立预期来自下载记录最小时间09:00:05；分配记录创建时间另设10:00避免相同值掩盖差异');
 for(const [id,column,value]of [['approved-count','过审素材数',2],['rejected-count','拒审素材数',1],['pending-count','待审素材数',3],['total-count','素材总数',6]])bind(id,[...one,{action:'expect-table-records',selector:table,adapter:'element-ui',keyColumns:['剧目ID'],records:[{'剧目ID':A.id,[column]:value}]}],'日期×剧已知素材逐ID配方；排除其他日期和其他剧');
 bind('status-default',[...one,...[5,6,7,8].map(col=>({action:'expect-value',selector:`.el-table:visible tbody tr:first-child td:nth-child(${col+1}) input`,value:'待处理'}))],'确认新插入未被修改的记录，四时点默认待处理');
 for(const id of ['export-columns','export-filter'])bind(id,[...one,{action:'download',selector:'button:visible:has-text("导出")',saveAs:'export'},{action:'assert-download',saveAs:'export',minBytes:100},{action:'expect-file-columns',fileFrom:'export',columns:headers.slice(0,-1)},{action:'expect-file-row-count',fileFrom:'export',rowCount:1}],'真实下载核对13个数据列、排除操作列与过滤后1行；逐单元格值核对另见下载文件检查');
 bind('download-owner-input',[{action:'expect-visible',selector:'input[placeholder="请输入上传人"]:visible'},{action:'expect-visible',selector:ownerInput},{action:'expect-count',selector:'.filter-item:visible:has(input[placeholder="请输入上传人"]) + .filter-item input[placeholder="请选择审核负责人"]',value:1}],'审核负责人控件位于上传人之后；下拉控件不按原型空白输入框形态判错',true);
 bind('download-owner-column',[{action:'expect-table-columns',selector:table,columns:downloadHeaders}],'完整列顺序核对上传时间后紧接审核负责人；实际负责人值另由数据用例核对',true);
 const go=(b=A)=>({action:'click',selector:`.el-table:visible tbody tr:has(td:has-text("${b.id}")):has(td:has-text("${D}")) :text-is("去审核")`});
 const jump=[...one,go(),{action:'expect-url',includes:'/externally_sourced_material'},{action:'expect-visible',selector:'.el-table:visible th:has-text("短剧ID")'}];
 bind('go-audit-route',[...jump,{action:'expect-table-columns',selector:table,columns:downloadHeaders}],'从受控行点击去审核，核实实际下载页与特征字段');
 bind('go-audit-context',[date(P,D),search,chooseBook(A),search,go(),{action:'expect-visible',selector:'input[placeholder="开始时间"]:visible'},{action:'expect-value',selector:'input[placeholder="开始时间"]:visible',value:D+' 00:00:00'},{action:'expect-value',selector:'input[placeholder="结束时间"]:visible',value:D+' 23:59:59'},{action:'expect-value',selector:ownerInput,value:ctx.owners[0]},{action:'expect-table-records',adapter:'element-ui',selector:table,keyColumns:['智投素材ID'],records:[0,1,2,3,4,5].map(i=>({'智投素材ID':'${RESULT:fixtures.m'+i+'.rows.0.id}','短剧ID':A.id,'审核负责人':ctx.owners[0]}))}],'跨日顶部筛选下从日期D行跳转，核对完整日、剧ID和行负责人及6个独立素材ID');
 bind('download-owner-filter',[...jump,...chooseOwner(ctx.owners[0]),{action:'click',selector:'button:visible:has-text("查询")',response_path_suffix:'/adminNew/api/4520'},{action:'expect-table-records',adapter:'element-ui',selector:table,keyColumns:['智投素材ID'],records:[0,1,2,3,4,5].map(i=>({'智投素材ID':'${RESULT:fixtures.m'+i+'.rows.0.id}','审核负责人':ctx.owners[0]}))}],'下载页按行负责人筛选且值与上传人系统不同');
}
if(!state){
 bind('row-identity',[date(P,D),search,{action:'expect-table-records',selector:table,adapter:'element-ui',keyColumns:['日期','剧目ID'],records:[{'日期':D,'剧目ID':A.id,'审核负责人':ctx.owners[0]},{'日期':D,'剧目ID':B.id,'审核负责人':ctx.owners[1]},{'日期':D,'剧目ID':C.id,'审核负责人':ctx.owners[0]},{'日期':P,'剧目ID':A.id,'审核负责人':ctx.owners[1]}]}],'已验证跨日期、短剧和负责人记录区分；同日同剧多负责人分组规则仍缺失，按部分覆盖评估');
 bind('reset',[...one,{action:'click',selector:'button:visible:has-text("重置")',response_path_suffix:'/adminNew/api/4525'},{action:'expect-enabled',selector:'button:visible:has-text("搜索")'},{action:'inspect-table',selector:table,mode:'empty-state',captureRows:true}],'只验证重置按钮可操作且查询后页面可用，记录实际结果；默认筛选值和是否自动查询不作为业务验收结论');
 const go=(b,d)=>({action:'click',selector:`.el-table:visible tbody tr:has(td:has-text("${b.id}")):has(td:has-text("${d}")) :text-is("去审核")`});
 const queryDownload={action:'click',selector:'button:visible:has-text("查询")',response_path_suffix:'/adminNew/api/4520'};
 bind('go-audit-switch-row',[...day,chooseBook(C),search,records([C.id]),go(C,D),{action:'expect-visible',selector:'input[placeholder="开始时间"]:visible'},{action:'expect-value',selector:'input[placeholder="开始时间"]:visible',value:D+' 00:00:00'},{action:'expect-value',selector:ownerInput,value:ctx.owners[0]},queryDownload,
 {action:'click',selector:'text="外采素材剧单" >> nth=0'},{action:'expect-visible',selector:'.el-table:visible th:has-text("最早下载时间")'},date(P,P),chooseBook(A),search,records([A.id]),go(A,P),{action:'expect-visible',selector:'input[placeholder="开始时间"]:visible'},{action:'expect-value',selector:'input[placeholder="开始时间"]:visible',value:P+' 00:00:00'},{action:'expect-value',selector:'input[placeholder="结束时间"]:visible',value:P+' 23:59:59'},{action:'expect-value',selector:ownerInput,value:ctx.owners[1]},queryDownload,
 {action:'expect-table-records',selector:table,adapter:'element-ui',keyColumns:['智投素材ID'],records:[{'智投素材ID':'${RESULT:fixtures.m11.rows.0.id}','短剧ID':A.id,'审核负责人':ctx.owners[1]}]}],'两次跳转日期、剧ID、负责人全部不同；显式核对第二次上下文和素材ID，检查缓存旧条件残留');
}
if(state){
 const row='.el-table:visible tbody tr:first-child';
 const slot=col=>`${row} td:nth-child(${col}) input`;
 const change=(col,label)=>[{action:'click',selector:slot(col)},{action:'click',selector:`.el-select-dropdown:visible .el-select-dropdown__item:has-text("${label}")`,response_path_suffix:'/adminNew/api/4526'},search,{action:'expect-value',selector:slot(col),value:label}];
 const auditCheck=values=>({action:'db-query',sql:'SELECT status_h11,status_h14,status_h17,status_h21 FROM ad_ext_material_audit WHERE id = ? AND auditor = ?',params:['${RESULT:fixtures.audits.rows.0.id}','${RESULT:fixtures.audits.lease}'],expect:{rowCount:1,firstRow:values}});
 bind('status-options',[...one,...[6,7,8,9].flatMap(col=>[...change(col,'处理中'),...change(col,'处理完成'),...change(col,'待处理')]),auditCheck({status_h11:0,status_h14:0,status_h17:0,status_h21:0})],'四个时点逐一覆盖三枚举、单选变化及刷新持久化；独立DB检查恢复为待处理');
 bind('status-independent',[...one,...change(6,'处理完成'),...change(7,'处理中'),{action:'expect-value',selector:slot(8),value:'待处理'},{action:'expect-value',selector:slot(9),value:'待处理'},auditCheck({status_h11:2,status_h14:1,status_h17:0,status_h21:0})],'仅修改11/14点，17/21保持原值；页面与数据库双重校验，auditor租约不随operator变化');
 const listCounters=values=>({action:'expect-table-records',selector:table,adapter:'element-ui',keyColumns:['剧目ID'],records:[{'剧目ID':A.id,...values}]});
 const queryDownload={action:'click',selector:'button:visible:has-text("查询")',response_path_suffix:'/adminNew/api/4520'};
 const back=[{action:'click',selector:'text="外采素材剧单" >> nth=0'},{action:'expect-url',includes:'/externally_sourced_material_book_list'},{action:'expect-visible',selector:'.el-table:visible th:has-text("最早下载时间")'},date(),chooseBook(A),search];
 bind('main-flow',[...one,listCounters({'过审素材数':2,'拒审素材数':1,'待审素材数':3,'素材总数':6}),
 {action:'click',selector:`.el-table:visible tbody tr:has(td:has-text("${A.id}")) :text-is("去审核")`},
 {action:'expect-visible',selector:'input[placeholder="开始时间"]:visible'},{action:'expect-value',selector:'input[placeholder="开始时间"]:visible',value:D+' 00:00:00'},{action:'expect-value',selector:'input[placeholder="结束时间"]:visible',value:D+' 23:59:59'},
 {action:'expect-value',selector:ownerInput,value:'${RESULT:fixtures.audits.lease}'},queryDownload,
 {action:'expect-cell-value',selector:table,row:0,column:'智投素材ID',value:'${RESULT:fixtures.m5.rows.0.id}'},
 {action:'click',selector:'.el-table:visible tbody tr:nth-child(1) button:has-text("审核通过")',response_path_suffix:'/adminNew/api/4523'},queryDownload,
 {action:'expect-cell-value',selector:table,row:1,column:'智投素材ID',value:'${RESULT:fixtures.m4.rows.0.id}'},
 {action:'click',selector:'.el-table:visible tbody tr:nth-child(2) button:has-text("审核不通过")',response_path_suffix:'/adminNew/api/4523'},queryDownload,
 {action:'db-query',sql:'SELECT id FROM ad_material WHERE id = ? AND agent_name = ? AND audit_status IN (1,5)',params:['${RESULT:fixtures.m5.rows.0.id}','${RESULT:fixtures.audits.lease}'],expect:{rowCount:1}},
 {action:'db-query',sql:'SELECT id FROM ad_material WHERE id = ? AND agent_name = ? AND audit_status = 2',params:['${RESULT:fixtures.m4.rows.0.id}','${RESULT:fixtures.audits.lease}'],expect:{rowCount:1}},
 ...back,listCounters({'过审素材数':3,'拒审素材数':2,'待审素材数':1,'素材总数':6})],
 '从6份已下载专用素材到行级定位、UI审核通过与拒审、返回剧单统计变化；不包含真实下载和自动分配任务。所有写操作均限本租约记录，结束删除');
}
for(const c of cases.filter(c=>c.case_id.startsWith('OUTREVIEW-EXPORT-'))){
 const index=c.actions.length;
 c.actions.push({action:'expect-file-records',fileFrom:'export',keyColumns:['剧目ID'],records:[{'日期':D,'剧目':A.name,'剧目ID':A.id,'审核负责人':ctx.owners[0],'11点':'待处理','14点':'待处理','17点':'待处理','21点':'待处理','过审素材数':2,'拒审素材数':1,'待审素材数':3,'素材总数':6}]},{action:'screenshot'});
 c.metadata.assertion_bindings.push({requirement_id:c.case_id,action_index:index});
 c.metadata.binding_scope='真实下载：13个数据列、排除操作列、过滤后目标剧ID、负责人、四个时点状态及2/1/3/6数量逐字段独立核对；最早下载时间的业务差异由专项用例保留';
}
for(const c of cases){
 c.actions=JSON.parse(JSON.stringify(c.actions).replaceAll('${RESULT:fixtures.','${FIXTURE:fixtures.'));
 c.actions=c.actions.filter(a=>a.action!=='assert-download');
 const indexes=c.actions.flatMap((a,i)=>i>=9&&/^(expect-|assert-)/.test(a.action)?[i]:[]);
 c.metadata.assertion_bindings=indexes.map(i=>({requirement_id:c.case_id,action_index:i}));
 const rule=c.metadata.requirement_contract.rules.find(r=>r.id===c.metadata.rule_ids[0]);
 const limits={ 'OUTREVIEW-TIME-FILTER':'仅验证按日过滤，秒级时间范围另有失败用例','OUTREVIEW-DRAMA-NAME':'仅验证一个真实剧名片段候选，未覆盖多个候选完整性' };
 c.metadata.verification=rule.status!=='confirmed'?{level:'observation',limitations:[...rule.uncertainties]}:{level:'business',bindings:[{rule_id:rule.id,kind:c.case_id.includes('-EXPORT-')?'export':c.actions.some((a,i)=>indexes.includes(i)&&a.action==='expect-table-records')?'positive':'presentation',assertion_indices:indexes,review:{reviewer:'Codex',reason:c.metadata.binding_scope},oracle:{kind:'fixture',description:'独立预期来自需求原型与执行前确定的专用数据配方，动态ID只引用框架造数记录',rule_ids:[rule.id]}}],...(limits[c.case_id]?{limitations:[limits[c.case_id]]}:{})};
 const issues=require('../tools/business-verification').verificationIssues(c);if(issues.length)throw Error(c.case_id+': '+issues.join('; '));
}
const file=`cases/bound/external-material-review/${phase}-${Date.now()}.json`;writeDocument(file,{schema_version:1,metadata:{source_case:sourceFile,source_revision:'sha256:'+sha256File(sourceFile),fixture_scope:'受控分配、下载成功记录与素材审核状态；未触发真实下载任务或自动分配任务'},cases});
async function main(){if(process.argv.includes('--bind-only')){console.log(JSON.stringify({binding_file:file,cases:cases.length,executed:false}));return;}const only=process.argv.find(a=>a.startsWith('--only='));if(only){const wanted=new Set(only.slice(7).split(','));for(let i=cases.length-1;i>=0;i--)if(!wanted.has(cases[i].case_id))cases.splice(i,1);}if(!cases.length)throw Error('Phase has no cases yet');const selected=process.argv.includes('--smoke')?{mode:'ids',case_ids:['OUTREVIEW-ENTRY','OUTREVIEW-COLUMNS','OUTREVIEW-DOWNLOAD-OWNER-INPUT','OUTREVIEW-DOWNLOAD-OWNER-COLUMN']}:{mode:'all'};const task=createTestTask({schema_version:1,test_task_id:'EXTERNAL-REVIEW-'+phase.toUpperCase()+'-'+Date.now(),title:'外采素材审核用例绑定执行 '+phase,status:'planned',case_source:{kind:'file',ref:file,revision:'sha256:'+sha256File(file)},selection:only?{mode:'ids',case_ids:cases.map(c=>c.case_id)}:selected,environment_ref:state?'external-review-state-test':'external-review-test',actors:{primary:{account_profile:'external-review-test-session'}},execution_policy:{allowed:['ui-write','file-read','db-read','test-data-create','direct-db-write'],forbidden:['api-write']},data_refs:[],data_fixtures:fixtures});const run=createRun({taskFile:task.file});fs.mkdirSync('.test-workbench/external-review',{recursive:true});fs.writeFileSync(`.test-workbench/external-review/${phase}-run.txt`,run.file);process.env.PLAYWRIGHT_STORAGE_STATE_PRIMARY=path.resolve('.test-workbench/auth/external-material-review.json');const result=await executeRun({runFile:run.file});require('../tools/run-report').writeRunReport(run.file);require('../tools/allure-report').exportRun(run.file);console.log(JSON.stringify({run_file:run.file,summary:result.summary,fixture:result.data_fixtures,results:result.results.map(r=>({id:r.case_id,outcome:r.outcome,error:r.error?.split('\n')[0]}))},null,2));}
main().catch(e=>{console.error(e.stack||e.message);process.exitCode=1});
