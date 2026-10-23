const fs=require('fs');
let s=fs.readFileSync('scripts/prepare-top-drama-filter-scope.cjs','utf8');
const writeStart=s.indexOf('fs.writeFileSync(dir+'),writeEnd=s.indexOf("let s=fs.readFileSync",writeStart);
s=s.slice(0,writeStart)+"fs.writeFileSync(dir+'/date-single-day-decision.md','# 日期单日筛选验收规则\\n\\n用户确认：只能选择当天，按单日筛选验证；不再要求跨日区间。\\n\\n本次仅重跑TOPDRAMA-FILTER-DATE：分别选择2026-10-01、2026-10-02，起止日期应相同，查询结果只能统计所选当天数据。其他43条与执行流程不变。\\n');\n"+s.slice(writeEnd);
s=s.replaceAll('filter-scope-decision.md','date-single-day-decision.md');
s=s.replaceAll('用户确认：所有默认都是全部。','用户确认：只能选择当天，按单日筛选验证；不再要求跨日区间。');
s=s.replace(".filter(id=>!process.argv.includes('--pending-only')||['TOPDRAMA-FILTER-BUSINESS','TOPDRAMA-FILTER-OWNER'].includes(id))",".filter(id=>id==='TOPDRAMA-FILTER-DATE')");
s=s.replaceAll('默认全部；日期按区间筛选，包含起止时间','日期仅按单日筛选，起止为所选当天；结果不混入其他日期数据');
s=s.replace("c.actions.find(a=>a.action==='api-request')", "(c.actions.find(a=>a.action==='api-request')||current.cases.find(x=>x.case_id==='TOPDRAMA-FILTER-BUSINESS').actions.find(a=>a.action==='api-request'))");
const start=s.indexOf(" if(key==='DATE')"),end=s.indexOf(" if(key==='BUSINESS')",start);
s=s.slice(0,start)+` if(key==='DATE'){
 const totals=new Map();for(const r of oldTask.data_fixtures[0].rows.filter(r=>r.cdate==='2026-10-02'))totals.set(r.book_id,(totals.get(r.book_id)||0)+r.consume);
 const day2=[...totals].map(([bookId,consume])=>({bookId,consume})).sort((a,b)=>b.consume-a.consume).slice(0,10);
 const sameDayAssertions=d=>['开始日期','结束日期'].map(p=>({action:'expect-value',selector:'.monitor-board-page input[placeholder="'+p+'"]:visible',value:d}));
 steps=[date(),...sameDayAssertions('2026-10-01'),...search,ui(rows),api(c,{},rows),{...date(),value:['2026-10-02','2026-10-02']},...sameDayAssertions('2026-10-02'),...search,ui(day2),api(c,{date:'2026-10-02',compareDate:'2026-10-01'},day2)];
 }
`+s.slice(end);
s=s.replaceAll('update-top-drama-filter-scope.js','update-top-drama-date-single.js').replaceAll('other_cases_unchanged:37','other_cases_unchanged:43');
s=s.replaceAll('七条筛选规则已按用户确认更新并重新执行，不再将默认值、多选规则列为待确认；其余37条与流程未修改。','日期用例更正为单日筛选并重跑，分别验证两天的结果不混合；其余43条与流程未修改。');
eval(s);
