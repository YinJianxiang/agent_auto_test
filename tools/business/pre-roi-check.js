'use strict';
const {operate}=require('../data/session');
const {withOwnedRows}=require('../data/owned-rows');
const {calculate,compare,redisRequest,ROW_COLUMNS,RELATION_COLUMNS}=require('./client-pre-roi');
const {refresh}=require('./pre-roi-refresh');
const {check}=require('../data/mysql-plan');
const table='ad_advertiser_client_pay_channel_day';
const relationTable='ad_unsubscribe_cost_relation_new';
const today=()=>new Date().toLocaleDateString('sv-SE',{timeZone:'Asia/Shanghai'});
async function query(input,call=operate) {
  const reply=await call('mysql','query',input,{purpose:'verify'});
  check(reply.status==='SUCCEEDED' && !reply.result.truncated,'INCOMPLETE_INPUT');
  return reply.result.rows;
}
async function relations(date,call=operate) {
  const dates=await query({table:relationTable,columns:['effective_date'],groupBy:['effective_date'],orderBy:[{column:'effective_date',direction:'DESC'}],limit:100},call);
  const current=dates.find(r=>r.effective_date && r.effective_date<=date);
  check(current,'NO_EFFECTIVE_SETTINGS');
  return query({table:relationTable,where:current,columns:RELATION_COLUMNS,limit:500},call);
}
async function inspect(entry,call=operate) {
  const reply=await call('redis','batch',redisRequest(entry),{purpose:'verify'});
  const observed=compare(entry,reply);
  const node=reply.result?.items[0]?.node;
  const types=await call('redis','type',{node:'all',key:entry.key,db:0},{purpose:'verify'});
  const actualNodes=types.result?.items.filter(i=>i.value!=='none') || [];
  const exact=types.status==='SUCCEEDED' && actualNodes.length===1 && actualNodes[0].node===node && actualNodes[0].value==='string';
  return {...observed,ok:observed.ok && exact,status:observed.ok && !exact?'SHARD_OR_TYPE_MISMATCH':observed.status,
    node,actualNodes:actualNodes.map(i=>i.node),type:actualNodes[0]?.value??'none',key_id:reply.objects?.[0]?.key_ids[0],
    evidence:[reply.operation_id,types.operation_id]};
}
const isolationFields=['account','book_id','channel_code'];
async function checkIsolation(fixtures,date,owned,call) {
  for(const field of isolationFields) {
    const values=fixtures.map(f=>String(f.row[field]).trim().toLowerCase());
    check(values.every(Boolean) && new Set(values).size===fixtures.length,'DUPLICATE_'+field.toUpperCase());
    const hits=await query({table,columns:[...isolationFields,'pline_form','media','cdate'],where:{cdate:date,[field]:fixtures.map(f=>f.row[field])},limit:3},call);
    check(owned ? hits.length===fixtures.length && fixtures.every(f=>hits.some(r=>[...isolationFields,'pline_form','media','cdate'].every(k=>String(r[k])===String(f.row[k])))) : hits.length===0,'ISOLATION_CONFLICT_'+field.toUpperCase());
  }
}
async function expected(sample,date,settings,call) {
  const rows=await query({table,columns:[...ROW_COLUMNS,'account','channel_code'],where:{cdate:date,book_id:sample.book_id},limit:2},call);
  check(rows.length===1 && [...ROW_COLUMNS,'account','channel_code'].every(k=>String(rows[0][k])===String(sample[k]) || (['consume','n_recharge_uv','n_subscribe_uv','n_active_unsubscribe_uv','n_sign_failed_uv'].includes(k) && rows[0][k]!=null && sample[k]!=null && Number(rows[0][k])===Number(sample[k]))),'SAMPLE_CHANGED');
  const params={bookId:sample.book_id,plineForm:sample.pline_form,date,relations:settings,rows};
  const a=calculate({...params,scope:'toutiao'}), b=calculate({...params,scope:'checkout'});
  check(rows.length===1 && a.entries.length===2 && a.entries.every((e,i)=>e.positive && e.percent===b.entries[i]?.percent),'NOT_ISOLATED_OR_INELIGIBLE');
  return a.entries;
}
// Input is a locally reviewed recipe, never loaded from an external project.
// Each line is a real same-line baseline with an approved isolated account and book.
async function verifyTwoRounds(samples,{call=operate,lease=withOwnedRows,trigger=refresh,report=()=>{},sharedRefreshApproval,wait=ms=>new Promise(r=>setTimeout(r,ms))}={}) {
  const date=today();
  check(Array.isArray(samples) && samples.length===2 && new Set(samples.map(s=>s.row.book_id)).size===2,'TWO_TITLES_REQUIRED');
  const settings=await relations(date,call);
  const fixtures=[];
  for (const line of ['cltmain','cltplay']) {
    const sample=samples.find(s=>s.row.pline_form===line);
    check(sample?.isolationReviewed===true && sample.baselineDate<date,'REVIEW_REQUIRED');
    const {row,nextRecharge}=sample;
    check(row.cdate===date && String(row.media)==='2' && row.book_id && row.channel_code && row.account && row.app_name && row.os_type && row.placement_mode,'INVALID_SAMPLE');
    check(Number.isSafeInteger(nextRecharge) && nextRecharge>0 && nextRecharge!==Number(row.n_recharge_uv) && nextRecharge<=Number(row.active),'INVALID_CHANGE');
    const match={media:row.media,pline_form:line,book_id:row.book_id,account:row.account,app_name:row.app_name,placement_mode:row.placement_mode,os_type:row.os_type};
    const {placement_mode,...source}=match;
    const baseline=await query({table,columns:['channel_code','placement_mode'],where:{...source,cdate:sample.baselineDate,channel_code:sample.baselineChannel},limit:1},call);
    check(baseline.length===1 && (baseline[0].placement_mode===placement_mode || (baseline[0].placement_mode==null && sample.modeReviewed===true)),'BASELINE_NOT_FOUND');
    const account=await query({table:'ad_account',columns:['status'],where:{media:'2',account:row.account,status:'1'},limit:1},call);
    check(account.length===1 && String(account[0].status)==='1','INACTIVE_ACCOUNT');
    const projected=[row,{...row,n_recharge_uv:nextRecharge}].map(r=>calculate({date,scope:'toutiao',rows:[r],relations:settings,bookId:r.book_id,plineForm:line}).entries);
    check(projected.every(entries=>entries.length===2 && entries.every(e=>e.positive)) && projected[0][0].percent!==projected[1][0].percent,'NO_MEASURABLE_CHANGE');
    for(const entry of projected[0]) {
      const absent=await call('redis','exists',{node:'all',db:0,key:entry.key},{purpose:'verify'});
      check(absent.status==='SUCCEEDED' && absent.result.items.length && absent.result.items.every(i=>i.value===0),'CACHE_NOT_ISOLATED');
    }
    fixtures.push({table,row,identity:{...match,cdate:date,channel_code:row.channel_code},nextRecharge});
  }
  await checkIsolation(fixtures,date,false,call);
  return lease(fixtures,async ({id})=>{
    const results=[];
    for(const round of [1,2]) {
      check(date===today(),'BUSINESS_DAY_CHANGED');
      if(round===2) {
        const updated=await call('mysql','batch',{steps:fixtures.map(f=>({op:'update',table,where:{...f.identity,n_recharge_uv:f.row.n_recharge_uv},values:{n_recharge_uv:f.nextRecharge},expected:1}))},{purpose:'prepare'});
        check(updated.status==='SUCCEEDED' && updated.transaction==='COMMITTED','UPDATE_NOT_VERIFIED');
      }
      const entries=[];
      await checkIsolation(fixtures,date,true,call);
      for(const f of fixtures) entries.push(...await expected(round===1?f.row:{...f.row,n_recharge_uv:f.nextRecharge},date,settings,call));
      if(round===2)check(entries.every((e,i)=>e.percent!==results[0][i].expected),'UNCHANGED_EXPECTATION');
      // Count all media without loading other users' rows. Scope approval is independent of sample isolation.
      const [batch]=await query({table,columns:[{fn:'COUNT',column:'*',as:'n'}],where:{cdate:date}},call);
      const count=Number(batch?.n);
      check(Number.isSafeInteger(count) && count>=fixtures.length,'BATCH_SCOPE_UNKNOWN');
      const unrelated=count-fixtures.length;
      const granted=sharedRefreshApproval?.date===date && sharedRefreshApproval.operation==='CLIENTREFRESHPREROI' &&
        sharedRefreshApproval.environment==='market-admin-test' && sharedRefreshApproval.allEligible===true &&
        typeof sharedRefreshApproval.reference==='string' && !!sharedRefreshApproval.reference.trim();
      await report({round,id,unrelated,scope:'all-eligible',sharedAuthorized:granted,expected:entries.map(e=>e.percent)});
      check(!unrelated || granted,'SHARED_REFRESH_AUTHORIZATION_REQUIRED');
      check(date===today(),'BUSINESS_DAY_CHANGED');
      const start=Date.now();
      const receipt=await trigger();
      await report({round,id,operation_id:receipt.operation_id,status:receipt.status});
      check(receipt.status==='SUBMITTED_NOT_VERIFIED' && !receipt.audit_error,'REFRESH_UNCONFIRMED');
      let checks;
      for(let n=0;n<12;n++) {
        if(n)await wait(2000);
        checks=[];
        for(const entry of entries) {
          const read=await inspect(entry,call);
          checks.push({...read,line:entry.parts[0],dimension:entry.osType===null?'total':'os',osType:entry.osType,
            observedAt:new Date().toISOString(),expiresAt:read.pttl>0?new Date(Date.now()+read.pttl).toISOString():null});
        }
        if(checks.every(c=>c.ok && c.pttl>=86400000-(Date.now()-start)-3000))break;
      }
      await report({round,id,checks});
      check(checks.every(c=>c.ok && c.pttl>=86400000-(Date.now()-start)-3000),'CACHE_NOT_VERIFIED');
      results.push(checks);
    }
    return results;
  });
}
module.exports={query,relations,inspect,verifyTwoRounds,today,table};
