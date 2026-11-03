'use strict';
const fs = require('node:fs');
const {readDocument,writeDocument,sha256File} = require('./common');

function pin(file) {return {file,sha256:sha256File(file)};}
function executionReview(metadata={}) {
 const ref=metadata.rule_trace;
 if(!ref?.manifest)return {status:'not-evaluated',blocked:false,note:'未配置规则追溯；执行通过不等于业务规则验收。'};
 try {
  const review=evaluate(readDocument(ref.manifest));
  if(review.status==='needs-review')return {status:'stale',blocked:true,stale:review.stale,note:'追溯文件已变化或缺失，需要重新审核后执行。'};
  return {status:ref.status==='needs-review'?'needs-review':'historical-evidence-only',blocked:false,
    note:'历史映射版本有效；本次运行仍需关联具体规则，不能自动认定业务通过。'};
 }catch(error){return {status:'invalid',blocked:true,note:'规则追溯文件不可读取或引用无效。',reason:error.message};}
}
function generationReview(file) {
 const previous=evaluate(readDocument(file));
 return {manifest:file,status:'needs-review',previous_status:previous.status,
   stale:previous.stale,note:'新生成用例必须重新审核映射，不能继承历史Run的通过结论。'};
}
function evaluate(manifest) {
  const stale = (manifest.revisions || []).filter(ref=>!fs.existsSync(require('./output-store').resolve(ref.file))||sha256File(ref.file)!==ref.sha256).map(ref=>ref.file);
  const pinned = new Set((manifest.revisions || []).map(ref=>ref.file));
  if (!pinned.has(manifest.baseline)) throw new Error('BASELINE_REVISION_REQUIRED');
  if (stale.length) return {status:'needs-review',stale,coverage:null,rules:[],note:'文件变化或缺失，原审核结论不再代表当前版本。'};
  const baseline=readDocument(manifest.baseline);
  for(const c of baseline.cases) for(const ref of c.metadata?.evidence_refs || []) {
    if(!pinned.has(ref.file))throw new Error(`RULE_SOURCE_REVISION_REQUIRED: ${ref.file}`);
  }
  if(manifest.original_cases&&!pinned.has(manifest.original_cases))throw new Error('ORIGINAL_CASE_REVISION_REQUIRED');
  const originalIds=manifest.original_cases?new Set(readDocument(manifest.original_cases).cases.map(c=>c.case_id)):null;
  const ids=new Set(baseline.cases.map(c=>c.case_id));
  if(ids.size!==baseline.cases.length)throw new Error('DUPLICATE_RULE_ID');
  const reviews=manifest.rules || [];
  if(new Set(reviews.map(r=>r.rule_id)).size!==reviews.length || reviews.some(r=>!ids.has(r.rule_id)))throw new Error('INVALID_REVIEW_RULE_IDS');
  const rules=baseline.cases.map(rule=>{
    const review=reviews.find(r=>r.rule_id===rule.case_id);
    const original_case_ids=originalIds?(review?.original_case_suffix || '').split('/').filter(Boolean).map(suffix=>{
      const found=[...originalIds].filter(id=>id.endsWith('-'+suffix));
      if(found.length!==1)throw new Error(`ORIGINAL_CASE_REFERENCE_INVALID: ${suffix}`);
      return found[0];
    }):[];
    const links=(review?.links || []).map(link=>{
      for(const file of [link.cases,link.run])if(!pinned.has(file))throw new Error(`LINK_REVISION_REQUIRED: ${file}`);
      const cases=readDocument(link.cases).cases;
      const c=cases.find(c=>c.case_id===link.case_id);
      if(!c)throw new Error(`CASE_NOT_FOUND: ${link.case_id}`);
      if(!Array.isArray(link.assertions)||!link.assertions.length)throw new Error('ASSERTIONS_REQUIRED');
      const assertions=link.assertions.map(index=>{
        const a=c.actions[index];
        if(!Number.isInteger(index)||!a||! /^(expect-|assert-)/.test(a.action))throw new Error(`INVALID_ASSERTION_INDEX: ${index}`);
        return {index,action:a};
      });
      const run=readDocument(link.run);
      if(run.case_source_revision!==`sha256:${sha256File(link.cases)}`)throw new Error('RUN_CASE_REVISION_MISMATCH');
      const attempt=run.results?.[link.case_id]?.attempts?.at(-1);
      const recorded=attempt?.actual?.action_results || [];
      const evidenceComplete=assertions.every(a=>recorded.some(r=>r.index===a.index&&r.action===a.action.action));
      const validPass=attempt?.outcome==='PASS' && attempt.evidence_mode==='live' && run.status==='completed'
        && run.summary?.all_finished===true && run.summary?.cleanup_status==='cleaned' && evidenceComplete;
      return {...link,assertions,run_id:run.run_id,attempt_id:attempt?.attempt_id,
        result:validPass?'sample-pass':attempt?.outcome==='PASS'?'needs-evidence':attempt?.outcome || 'NOT_RUN',
        action_results:recorded.filter(r=>link.assertions.includes(r.index))};
    });
    return {rule_id:rule.case_id,title:rule.title,source:rule.metadata?.evidence_refs,
      original_case_ids,design:review?.design || '未审核',reason:review?.reason || '',reviewer:review?.reviewer || '',
      limitations:review?.limitations || '未评估完整业务覆盖',links};
  });
  return {status:'evaluated',coverage:null,stale:[],rules,note:'样本通过不等于规则全部覆盖；映射是显式审核记录，工具只核对版本及执行证据。'};
}
function render(result){
 const cell=v=>String(v??'').replace(/[\r\n]+/g,' ').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/\|/g,'&#124;').replace(/\[/g,'&#91;').replace(/\]/g,'&#93;');
 return ['# 规则—断言—执行追溯','',result.note,'',...(result.stale.length?['需复核文件：',...result.stale.map(f=>`- ${cell(f)}`),'']:[]),
 '| 规则 | 原生成用例设计 | 已绑定执行证据 | 剩余范围 |','|---|---|---|---|',
 ...result.rules.map(r=>`| ${cell(r.rule_id+' '+r.title)} | ${cell(r.design+'；'+r.reason)} | ${cell(r.links.map(l=>`${l.run_id} / ${l.case_id} / 动作[${l.assertions.map(a=>a.index).join(',')}] / ${l.result}`).join('；') || '未绑定')} | ${cell(r.limitations)} |`),''].join('\n');
}
if(require.main===module){try{
 const [file,out]=process.argv.slice(2);if(!file||!out)throw new Error('Usage: node tools/rule-trace.js <manifest.json> <output-prefix>');
 const result=evaluate(readDocument(file));writeDocument(out+'.json',result);fs.writeFileSync(out+'.md',render(result));
 console.log(JSON.stringify({status:result.status,rules:result.rules.length,stale:result.stale}));
 if(result.status==='needs-review')process.exitCode=2;
}catch(e){console.error(e.message);process.exitCode=1;}}
module.exports={pin,evaluate,render,generationReview,executionReview};
