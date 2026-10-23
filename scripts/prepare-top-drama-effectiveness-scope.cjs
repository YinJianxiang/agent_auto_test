const fs=require('fs');
const dir='docs/requirements/top-drama-1166882899001025662';
fs.writeFileSync(dir+'/effectiveness-scope-decision.md','# 新建有效率验收范围\n\n用户确认：数据来源不需要测试。\n\n仅针对TOPDRAMA-EFFECTIVENESS：验证报表层新建有效率等于新建有效数除以全部新建数，样本3/10应为30%。上游有效判定、来源及项目有效数折算不在本用例范围，不作为待确认项。其他用例及执行流程保持不变。\n');
let s=fs.readFileSync('scripts/update-top-drama-roi-scope.js','utf8');
s=s.replace("const ids=['TOPDRAMA-ROI-NEW-MEDIA-PAID','TOPDRAMA-ROI-NEW-MEDIA-FREE','TOPDRAMA-ROI-NATIVE-PAID','TOPDRAMA-ROI-NATIVE-FREE'];","const ids=['TOPDRAMA-EFFECTIVENESS'];");
const start=s.indexOf('const cases=ids.map'),end=s.indexOf('const origin=results.details');
s=s.slice(0,start)+`const cases=ids.map(id=>structuredClone(current.cases.find(c=>c.case_id===id)));
const c=cases[0],rule=c.metadata.requirement_contract.rules.find(r=>r.id===c.metadata.rule_ids[0]);
const expected='报表新建有效数3、新建总数10，新建有效率应为30%；仅验证报表计算。';
const contract=compileRequirementContract({complete:false,scope:'仅新建有效率报表计算',rules:[{id:rule.id,module:c.module,preconditions:rule.preconditions,inputs:rule.inputs,uncertainties:[],expected,evidence_refs:[...rule.evidence_refs,{file:dir+'/effectiveness-scope-decision.md',line:3,quote:'用户确认：数据来源不需要测试。'}],review:{status:'confirmed',reviewer:'Codex',reason:'用户明确排除上游数据来源，按独立样本检查报表公式'}}]});
c.expected=expected;c.preconditions=['报表样本新建总数10、有效数3','可访问盯盘管理者页面'];c.steps=['查询独立报表样本','核对新建总数10及有效率30%'];
c.metadata.requirement_contract=contract;c.metadata.plan_status='ready';c.metadata.requirement_evidence.expected=expected;c.metadata.test_inputs=['报表新建总数10、有效数3'];
c.metadata.binding_scope='仅验证报表新建有效率3/10=30%；上游数据来源、有效判定与折算不在范围';c.metadata.scope_decision=dir+'/effectiveness-scope-decision.md';
c.metadata.verification={level:'business',bindings:[{rule_id:rule.id,kind:'positive',assertion_indices:[5],oracle:{kind:'requirement',description:expected,rule_ids:[rule.id]},review:{reviewer:'Codex',reason:'独立报表样本预设有效3及新建10，原第6步断言新建数10与有效率30'}}]};
`+s.slice(end);
s=s.replaceAll('roi-scope','effectiveness-scope').replaceAll('ROI-SCOPE','EFFECTIVENESS-SCOPE').replaceAll('四条ROI仅按报表计算范围复核','新建有效率仅按报表计算复核').replaceAll('在用户确认范围内，报表收入、消耗及ROI计算检查通过','报表新建数10、有效数3对应有效率30%，计算检查通过').replaceAll('other_cases_unchanged:40','other_cases_unchanged:43');
const noteStart=s.indexOf("text+='\\n四条ROI");
if(noteStart>=0){const noteEnd=s.indexOf("fs.writeFileSync(dir+'/execution.md',text);",noteStart);s=s.slice(0,noteStart)+"text+='\\n新建有效率单条范围更新：仅验证报表3/10=30%，上游数据来源不在范围，不再作为待确认项。其余43条与流程未修改。\\n';"+s.slice(noteEnd);}
fs.writeFileSync('scripts/update-top-drama-effectiveness-scope.js',s);
