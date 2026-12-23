'use strict';

// Analyst-authored routing hints. Never compile a rule, task or authorization from them.
const {hashDefinition}=require('../common');
const {actionTags,canonical,modules,platforms,business,features}=require('./scope');
const text=v=>typeof v==='string' && v.trim().length>0;
function check(ok){ if(!ok) throw Error('INVALID_BUSINESS_CONTEXT'); }
function strings(values=[]) {
  check(Array.isArray(values) && values.every(text));
  return [...new Set(values.map(x=>x.trim()))];
}
function validate(value, catalog) {
  check(value && Array.isArray(value.scenarios));
  const ids=new Set(), rules=new Set(catalog?.rules?.map(r=>r.id));
  const scenarios=value.scenarios.map((s,i)=>{
    check(s && typeof s==='object' && !Array.isArray(s));
    const id=s.id ?? `s${i+1}`;
    check(text(id) && !ids.has(id)); ids.add(id);
    const basis=s.basis??'unknown';
    check(['explicit','inferred','unknown'].includes(basis));
    const out={id,basis};
    for(const [key,dict] of [['module',modules],['media',platforms]]) {
      check(s[key]==null || typeof s[key]==='string');
      if(s[key]?.trim()) out[key]=canonical(dict,s[key].trim());
    }
    for(const key of ['business_line','features','objects','actions','excluded_actions','rule_ids','evidence_refs']) {
      const values=strings(s[key]);
      if(values.length || s[key]!==undefined && ['features','excluded_actions'].includes(key)) out[key]=values;
    }
    if(out.business_line) out.business_line=out.business_line.map(x=>canonical(business,x));
    if(out.features) out.features=out.features.map(x=>canonical(features,x));
    const excluded=actionTags(out.excluded_actions);
    check(!actionTags(out.actions)?.some(a=>excluded?.includes(a)));
    if(basis==='explicit') check(out.evidence_refs?.length);
    if(catalog) for(const key of out.rule_ids||[]) check(rules.has(key));
    for(const ref of out.evidence_refs||[]) {
      const doc=/^doc:([1-9]\d*)$/.exec(ref);
      if(doc) check(!catalog || catalog.documents?.[Number(doc[1])-1]);
      else if(ref.startsWith('rule:')) check(ref.length>5 && (!catalog || rules.has(ref.slice(5))));
      else if(ref.startsWith('review:')) check(ref.length>7 && (!catalog || catalog.review_items?.some(r=>r.id===ref.slice(7))));
      else check(false);
    }
    return out;
  });
  const result={scenarios};
  for(const key of ['uncertainties','knowledge_gaps']) {
    const values=strings(value[key]);
    if(values.length) result[key]=values;
  }
  return result;
}

function apply(current,patch,catalog) {
  const changes=new Map(current.scenarios.map(s=>[s.id,s]));
  const removed=strings(patch.remove);
  for(const id of removed) check(changes.delete(id));
  const additions=validate({scenarios:patch.scenarios??[]},catalog);
  for(const s of additions.scenarios) { check(!removed.includes(s.id)); changes.set(s.id,s); }
  return validate({...current,...patch,scenarios:[...changes.values()]},catalog);
}
function resolve(catalog,updates=[]) {
  if(!catalog?.business_context && !updates.length) return;
  let value=validate(catalog.business_context??{scenarios:[]},catalog);
  for(const entry of updates) {
    check(entry.base===hashDefinition(value));
    value=apply(value,entry.patch,catalog);
  }
  return value;
}
function revise(catalog,updates,input,cases=[]) {
  const current=resolve(catalog,updates)??{scenarios:[]};
  check(text(input.reason) && strings(input.evidence_refs).length);
  validate({scenarios:[{evidence_refs:input.evidence_refs}]},catalog);
  const patch={};
  for(const key of ['scenarios','remove','uncertainties','knowledge_gaps']) if(input[key]!==undefined) patch[key]=input[key];
  if(patch.scenarios) {
    check(Array.isArray(patch.scenarios) && patch.scenarios.every(s=>text(s?.id)));
    patch.scenarios=validate({scenarios:patch.scenarios},catalog).scenarios;
  }
  const next=apply(current,patch,catalog), base=hashDefinition(current);
  if(input.base && input.base!==base) throw Error('STALE_BUSINESS_CONTEXT');
  const changed=[...new Set([...current.scenarios,...next.scenarios].map(s=>s.id))].filter(id=>
    hashDefinition(current.scenarios.find(s=>s.id===id)??null)!==hashDefinition(next.scenarios.find(s=>s.id===id)??null));
  const rules=new Set([...current.scenarios,...next.scenarios].filter(s=>changed.includes(s.id)).flatMap(s=>s.rule_ids||[]));
  let size;
  do {
    size=rules.size;
    for(const rule of catalog.rules) if(rule.depends_on?.some(id=>rules.has(id))) rules.add(rule.id);
  } while(size!==rules.size);
  const affected=cases.filter(c=>c.metadata?.rule_ids?.some(id=>rules.has(id))).map(c=>c.case_id);
  return {base,patch,reason:input.reason,evidence_refs:input.evidence_refs,at:new Date().toISOString(),
    impact:{scenarios:changed,rule_ids:[...rules],case_ids:affected}};
}
module.exports={validate,resolve,revise};
