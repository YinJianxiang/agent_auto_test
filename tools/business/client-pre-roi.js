'use strict';
// Pure oracle: no database, business runtime, wall clock or process environment.
const { businessKey } = require('../data/redis-business');
const { createHash } = require('node:crypto');
const ROW_COLUMNS = Object.freeze(['cdate','media','pline_form','book_id','placement_mode','os_type','consume',
  'n_recharge_uv','n_subscribe_uv','n_active_unsubscribe_uv','n_sign_failed_uv']);
const RELATION_COLUMNS = Object.freeze(['effective_date','pline_form','os_type','placement_mode',
  'unsubscribe_rate','target_cost','computational_const']);
const TTL_SECONDS = 86400;
function requireInput(ok, code) { if (!ok) throw Error('CLIENT_PRE_ROI_' + code); }
function day(s) {
  requireInput(typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && Number.isFinite(Date.parse(s)) &&
    new Date(s).toISOString().slice(0,10) === s, 'INVALID_DATE');
  return s;
}
// Parse exact fixed point inputs, scaling only once. Each final division rounds half away from zero.
const SCALE = 10n ** 18n;
function decimal(value) {
  requireInput(typeof value === 'string' || (Number.isFinite(value) && Math.abs(value) <= Number.MAX_SAFE_INTEGER), 'INVALID_DECIMAL');
  const match = /^(-?)(\d{1,65})(?:\.(\d{1,18}))?$/.exec(String(value));
  requireInput(match,'INVALID_DECIMAL');
  return (match[1] ? -1n : 1n) * BigInt(match[2] + (match[3] || '').padEnd(18,'0'));
}
function rounded(n,d) {
  if (!d) return 0n;
  const sign = (n < 0n) !== (d < 0n) ? -1n : 1n;
  if (n < 0n) n = -n;
  if (d < 0n) d = -d;
  return sign * ((n + d / 2n) / d);
}
function fixed(n, places = 2) {
  const digits = (n < 0n ? -n : n).toString().padStart(places+1,'0');
  return (n < 0n ? '-' : '') + digits.slice(0,-places) + '.' + digits.slice(-places);
}
function exact(n) { return fixed(n,18).replace(/0+$/,'').replace(/\.$/,''); }
function sum(rows,key) { return rows.reduce((s,r)=>s+(r[key]===null?0n:decimal(r[key])),0n); }
function validateRow(row,columns) {
  requireInput(row && columns.every(k=>Object.hasOwn(row,k) && row[k]!==undefined),'MISSING_COLUMN');
}
function choose(relations,group,rate) {
  const candidates = relations.filter(r=>r.os_type!=null && r.placement_mode!=null && r.unsubscribe_rate!=null &&
    String(r.os_type)===group.osType && String(r.placement_mode)===group.placementMode);
  const tiers = candidates.map(r=>decimal(r.unsubscribe_rate));
  if (!tiers.length) return null;
  const above = tiers.filter(t=>t >= rate * SCALE / 100n);
  const selected = above.length ? above.reduce((a,b)=>a<b?a:b) : tiers.reduce((a,b)=>a>b?a:b);
  const matches = candidates.filter((_,i)=>tiers[i]===selected);
  const first=matches[0];
  requireInput(matches.every(m=>decimal(m.target_cost)===decimal(first.target_cost) &&
    decimal(m.computational_const)===decimal(first.computational_const)),'AMBIGUOUS_TIER');
  return first;
}
function computeGroup(group,relations) {
  const {rows,osType,placementMode}=group;
  const consume=sum(rows,'consume');
  const cancelled=rows.reduce((s,r)=>r.n_active_unsubscribe_uv===null || r.n_sign_failed_uv===null ? s :
    s+decimal(r.n_active_unsubscribe_uv)+decimal(r.n_sign_failed_uv),0n);
  const rate=rounded(cancelled*10000n,sum(rows,'n_subscribe_uv'));
  const cost=rounded(consume*100n,sum(rows,'n_recharge_uv'));
  const config=osType===null || !cost ? null : choose(relations,group,rate);
  const reason=osType===null?'NO_OS':!cost?'ZERO_COST':!config?'NO_TIER':null;
  const income=config ? rounded(decimal(config.target_cost)*decimal(config.computational_const)*consume*10000n,
    SCALE*SCALE*SCALE*cost) : 0n;
  return {consume,income,detail:{osType,placementMode,rowCount:rows.length,consume:exact(consume),
    unsubscribeRate:fixed(rate),rechargeCost:fixed(cost),eligible:!reason,reason,
    tier:config?exact(decimal(config.unsubscribe_rate)):null,contribution:fixed(income)}};
}
function calculate({date,plineForm,bookId,rows,relations,scope}) {
  day(date);
  requireInput(['toutiao','checkout'].includes(scope),'SCOPE_REQUIRED');
  requireInput(['cltmain','cltplay'].includes(plineForm),'UNSUPPORTED_PLINE');
  requireInput(Number.isSafeInteger(bookId) || typeof bookId==='string' && bookId.trim().length>0,'BOOK_REQUIRED');
  bookId=String(bookId);
  requireInput(Array.isArray(rows) && Array.isArray(relations),'ROWS_REQUIRED');
  let effectiveDate=null;
  for(const r of relations) {
    validateRow(r,RELATION_COLUMNS);
    if(r.effective_date!=null && day(r.effective_date)<=date && (!effectiveDate || r.effective_date>effectiveDate)) effectiveDate=r.effective_date;
  }
  const current=relations.filter(r=>effectiveDate && r.effective_date===effectiveDate && r.pline_form===plineForm);
  const buckets=new Map();
  for(const r of rows) {
    validateRow(r,ROW_COLUMNS);
    if(r.cdate!==date || String(r.book_id)!==bookId || scope==='toutiao' && String(r.media)!=='2') continue;
    // SQL does not group by pline_form; a mixed book cannot be assigned deterministically.
    requireInput(r.pline_form===plineForm,'AMBIGUOUS_BOOK_LINE');
    const osType=r.os_type===null?null:String(r.os_type);
    const placementMode=r.placement_mode===null?null:String(r.placement_mode);
    const id=JSON.stringify([osType,placementMode]);
    if(!buckets.has(id)) buckets.set(id,{osType,placementMode,rows:[]});
    buckets.get(id).rows.push(r);
  }
  const groups=[...buckets.values()].map(g=>computeGroup(g,current));
  const systems=[...new Set(groups.map(g=>g.detail.osType).filter(v=>v!==null))].sort();
  const entries=groups.length?[null,...systems].map(osType=>{
    const subset=groups.filter(g=>osType===null || g.detail.osType===osType);
    const valid=subset.filter(g=>g.detail.eligible);
    const consume=valid.reduce((s,g)=>s+g.consume,0n);
    const income=valid.reduce((s,g)=>s+g.income,0n);
    const percent=consume>0n?rounded(income*SCALE,consume):0n;
    const parts=[plineForm,bookId,...(osType===null?[]:[osType]),date];
    return {key:businessKey('BRC',parts),parts,osType,percent:fixed(percent),ratio:fixed(percent,4),
      positive:percent>0n,ttlSeconds:TTL_SECONDS,eligibleGroups:valid.length,validConsume:exact(consume),
      totalConsume:exact(subset.reduce((s,g)=>s+g.consume,0n))};
  }):[];
  return {date,scope,plineForm,bookId,effectiveDate,groups:groups.map(g=>g.detail),entries};
}
function redisRequest(entry) {
  requireInput(entry && entry.key===businessKey('BRC',entry.parts),'INVALID_KEY');
  const target={node:'auto',db:0,key:entry.key};
  return {steps:[{op:'get',...target,codec:'business'},{op:'pttl',...target}]};
}
function compare(entry,result) {
  const items=result?.result?.items ?? result?.items ?? result;
  const outcome=(status,actual=null,pttl=null)=>({ok:status==='MATCH',status,expected:entry.percent,actual,pttl});
  if(!Array.isArray(items) || items.length!==2 || (result.status && result.status!=='SUCCEEDED')) return outcome('READ_FAILED');
  const [get,ttl]=items;
  if(get?.op!=='get' || ttl?.op!=='pttl' || !items.every(i=>i.status==='SUCCEEDED' && i.db===0 &&
    Number.isInteger(i.node) && i.node>0 && i.node===get.node)) return outcome('READ_FAILED');
  if(result.objects) {
    const digest=createHash('sha256').update(entry.key).digest('hex').slice(0,20);
    if(result.objects.length!==2 || !result.objects.every(o=>o.key_ids?.length===1 && o.key_ids[0]===digest)) return outcome('KEY_MISMATCH');
  }
  const pttl=ttl.value;
  if(!Number.isSafeInteger(pttl)) return outcome('READ_FAILED');
  if(get.value===null && pttl===-2) return outcome('MISSING',null,pttl);
  if(!Number.isFinite(get.value)) return outcome('INVALID_VALUE',null,pttl);
  if(pttl<=0 || pttl>TTL_SECONDS*1000) return outcome('INVALID_TTL',get.value,pttl);
  if(Math.abs(get.value)>Number.MAX_SAFE_INTEGER || get.value!==Number(entry.percent)) return outcome('VALUE_MISMATCH',get.value,pttl);
  return outcome('MATCH',get.value,pttl);
}
module.exports={ROW_COLUMNS,RELATION_COLUMNS,TTL_SECONDS,calculate,redisRequest,compare};
