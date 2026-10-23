const fs=require('fs'),dir='docs/requirements/client-dashboard-1166882899001025722',note='\n\n## 2026-10-19：异常日期确认\n\n用户确认：对应天表up_date为空或晚于当前业务日期时，均不归入新剧、次新剧、老剧。正常及历史查询仍按当前业务日期与up_date的自然日差计算；历史查询日期不代替当前日期。\n';
for(const f of ['user-confirmations.md','test-cases.md','test-preparation.md'])fs.appendFileSync(dir+'/'+f,note);
fs.appendFileSync('docs/business-knowledge/dashboards/bytedance/client-dashboard-age.md',note);
const f='cases/generated/client-dashboard-1166882899001025722.json',d=JSON.parse(fs.readFileSync(f));
for(const c of d.cases){if(c.case_id.endsWith('AGE-NULL')||c.case_id.endsWith('AGE-FUTURE')){c.expected=['不归入新剧、次新剧、老剧；选择任一类别时不得返回该样本'];c.metadata.design_status='ready';c.metadata.pending_questions=(c.metadata.pending_questions||[]).filter(q=>q!=='Q4');}if(c.case_id.endsWith('AGE-HISTORY')){c.expected=['查询历史数据时，仍以当前业务日期减天表up_date的自然日差分类，不以历史查询日代替当前日期'];c.metadata.design_status='ready';c.metadata.pending_questions=(c.metadata.pending_questions||[]).filter(q=>q!=='Q2');}}
fs.writeFileSync(f,JSON.stringify(d,null,2));
