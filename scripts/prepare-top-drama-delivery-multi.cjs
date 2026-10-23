const fs=require('fs');
let s=fs.readFileSync('scripts/prepare-top-drama-filter-scope.cjs','utf8');
s=s.replaceAll('filter-scope-decision.md','delivery-multiselect-decision.md');
s=s.replaceAll('投放方式：只支持单选。','投放方式：用户更正为支持多选，多选取合集。');
s=s.replaceAll('投放方式只支持单选','投放方式支持多选，取所选方式合集');
s=s.replace(".filter(id=>!process.argv.includes('--pending-only')||['TOPDRAMA-FILTER-BUSINESS','TOPDRAMA-FILTER-OWNER'].includes(id))",".filter(id=>id==='TOPDRAMA-FILTER-DELIVERY')");
s=s.replace("filters={deliveryWayList:['自动订阅']};rows=expected(daily.filter(r=>r.delivery_way==='自动订阅'))", "filters={deliveryWayList:['常规投放','自动订阅']};rows=expected(daily)");
s=s.replaceAll('update-top-drama-filter-scope.js','update-top-drama-delivery-multi.js');
s=s.replaceAll('other_cases_unchanged:37','other_cases_unchanged:43');
s=s.replaceAll('七条筛选规则已按用户确认更新并重新执行，不再将默认值、多选规则列为待确认；其余37条与流程未修改。','投放方式单条更正为支持多选、取合集，并重新执行；其余43条与流程未修改。');
// Execute the preparation in this module so its relative tool references remain in scripts/.
eval(s);
