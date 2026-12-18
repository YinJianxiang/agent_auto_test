'use strict';
const {redisOptions,redisClient}=require('./clients');
const {performance} = require('node:perf_hooks');
const {isDeepStrictEqual} = require('node:util');
const {DataError,check} = require('./mysql-plan');
const {redact,secretKey} = require('./mysql-redact');
const {decodeBusiness} = require('./redis-business');

const types = {h:'hash',s:'set',l:'list',r:'list',z:'zset'};
const sizes = {hash:'hlen',set:'scard',list:'llen',zset:'zcard'};
const mask='[REDACTED]';
function decode(text,codec) {
  if (text===null) return null;
  if (codec==='raw') return text;
  try { return codec==='business'?decodeBusiness(text):JSON.parse(text); }
  catch { throw new DataError('DECODE_FAILED','FAILED'); }
}
function safe(x,value) {
  if (x.key && secretKey(x.key) || x.field && secretKey(x.field)) return mask;
  return redact(value);
}
function page(rows,x) {
  const values=rows.slice(x.offset,x.offset+x.limit);
  return {value:values,truncated:rows.length>x.offset+x.limit};
}
async function read(call,x,cap) {
  const {op,key,codec,limit,offset}=x;
  switch(op) {
    case 'ping': return {value:await call('ping')};
    case 'scan': {
      // COUNT is a hint. Resume inside an oversized response by replaying that cursor.
      const [cursor,keys]=await call('scan',x.cursor,'MATCH',x.prefix+'*','COUNT',cap);
      const stop=x.skip+limit, more=keys.length>stop;
      const next=more?{cursor:x.cursor,skip:stop}:{cursor,skip:0};
      return {value:keys.slice(x.skip,stop).map(k=>secretKey(k)?mask:redact(k)),next,truncated:more||cursor!=='0'};
    }
    case 'mget': {
      const values=await call('mget',...x.keys);
      return {value:values.map((v,i)=>safe({...x,key:x.keys[i]},decode(v,codec)))};
    }
    case 'get': case 'hget': {
      const v=await call(op,key,...(op==='hget'?[x.field]:[]));
      return {value:safe(x,decode(v,codec))};
    }
    case 'hexists': return {value:await call(op,key,x.field)};
    case 'sismember': case 'zscore': return {value:await call(op,key,x.wire)};
    case 'hgetall': case 'smembers': {
      const hash=op==='hgetall';
      check(await call(hash?'hlen':'scard',key)<=cap,'COLLECTION_LIMIT');
      const raw=await call(op,key);
      const rows=hash?Object.entries(raw).sort(([a],[b])=>a.localeCompare(b)):raw.sort();
      const result=page(rows,x);
      const value=hash?Object.fromEntries(result.value.map(([field,v])=>[field,safe({...x,field},decode(v,codec))])):
        result.value.map(v=>decode(v,codec));
      return {...result,value:safe(x,value)};
    }
    case 'lrange': case 'zrange': {
      const z=op==='zrange';
      const raw=await call(op,key,offset,offset+limit,...(z?['WITHSCORES']:[]));
      const rows=[];
      for(let i=0;i<raw.length;i+=z?2:1) rows.push(z?{member:decode(raw[i],codec),score:raw[i+1]}:decode(raw[i],codec));
      return {value:safe(x,rows.slice(0,limit)),truncated:rows.length>limit};
    }
    default: return {value:await call(op,key)}; // closed command set validated by plan
  }
}
async function snapshot(call,x,cap) {
  const {key,node,db}=x;
  const type=await call('type',key);
  const pttl=await call('pttl',key);
  const capturedAt=Date.now();
  check(type==='none'?pttl===-2:pttl>=-1,'STALE_KEY');
  let value=null;
  if (type==='string') {
    check(await call('strlen',key)<=65536,'SNAPSHOT_LIMIT');
    value=await call('get',key);
  } else if (type!=='none') {
    check(Object.hasOwn(sizes,type),'UNSUPPORTED_TYPE');
    check(await call(sizes[type],key)<=cap,'SNAPSHOT_LIMIT');
    if(type==='hash') value=await call('hgetall',key);
    if(type==='set') value=(await call('smembers',key)).sort();
    if(type==='list') value=await call('lrange',key,0,cap);
    if(type==='zset') value=await call('zrange',key,0,cap,'WITHSCORES');
  }
  check(Buffer.byteLength(JSON.stringify(value))<=1048576,'SNAPSHOT_LIMIT');
  return {node,db,type,pttl,capturedAt,value};
}
function mutation(x,before,cap) {
  const {op,key,wire,field,ttlMs}=x;
  const exists=before.type!=='none';
  if (x.createOnly) check(!exists,'KEY_EXISTS');
  const args=[key];
  let command=op, expected, expectType;
  if(['set','update'].includes(op)) {
    check(!exists || before.type==='string','WRONGTYPE');
    if (x.mode==='NX' && exists || x.mode==='XX' && !exists) return null;
    command='set'; args.push(wire);
    if (x.mode) args.push(x.mode);
    if (ttlMs) args.push('PX',ttlMs);
    expected=wire; expectType='string';
  } else if (['delete','del','expire','persist'].includes(op)) {
    command=op==='delete'?'del':op==='expire'?'pexpire':op;
    if (op==='expire') args.push(ttlMs);
    expectType=command==='del'?'none':before.type;
    expected=command==='del'?null:before.value;
  } else {
    const type=types[op[0]];
    check(!exists || before.type===type,'WRONGTYPE');
    const original=before.value;
    if (type==='hash') {
      const map=new Map(Object.entries(original||{}));
      args.push(field);
      if(op==='hset'){ args.push(wire); map.set(field,wire); } else map.delete(field);
      expected=Object.fromEntries(map);
    } else if (type==='set') {
      const set=new Set(original||[]);
      args.push(wire);
      if (op==='sadd') set.add(wire); else set.delete(wire);
      expected=[...set].sort();
    } else if (type==='list') {
      expected=[...(original||[])];
      if (op==='lrem') {
        args.push(x.count,wire);
        if (x.count<0) expected.reverse();
        let n=Math.abs(x.count)||Infinity;
        expected=expected.filter(v=>v!==wire || n--<=0);
        if (x.count<0) expected.reverse();
      } else { args.push(wire); if(op==='lpush') expected.unshift(wire); else expected.push(wire); }
    } else {
      const map=new Map();
      for(let i=0;i<(original||[]).length;i+=2) map.set(original[i],Number(original[i+1]));
      if(op==='zadd'){args.push(x.score,wire);map.set(wire,x.score);} else { args.push(wire);map.delete(wire); }
      expected=[...map].sort(([a,s],[b,t])=>s-t || Buffer.compare(Buffer.from(a),Buffer.from(b))).flat();
    }
    const size=type==='hash'?Object.keys(expected).length:expected.length/(type==='zset'?2:1);
    check(size<=cap,'COLLECTION_LIMIT');
    expectType=size?type:'none';
    if(!size) expected=null;
  }
  return {command,args,expected,expectType};
}
async function write(call,client,x,cap,item,saveBefore) {
  await call('watch',x.key);
  const before=await snapshot(call,x,cap);
  const mutationPlan=mutation(x,before,cap);
  if (!mutationPlan) return {value:null,applied:false,verified:true};
  const {command,args,expected,expectType}=mutationPlan;
  // Private recovery hook: exact RDB payload, never included in CLI output or audit.
  if (saveBefore) {
    const dump=before.type==='none'?null:await call('dumpBuffer',x.key);
    await saveBefore({...before,key:x.key,dump});
  }
  // Redis 3.x has no KEEPTTL. Use one conditional SET with the remaining
  // milliseconds, never a SET followed by a separate EXPIRE.
  if (x.keepTTL && before.type!=='none') {
    if (!x.mode) args.push('XX');
    if (before.pttl>=0) {
      const remaining=before.pttl-(Date.now()-before.capturedAt);
      check(remaining>0,'STALE_KEY');
      args.push('PX',remaining);
    }
  }
  // Pre-6.0.9 Redis does not invalidate WATCH on natural expiration. Avoid
  // recreating a collection with no TTL if its original expiry is imminent.
  if (before.pttl>=0 && !x.ttlMs && ['hset','sadd','lpush','rpush','zadd'].includes(x.op)) {
    const remaining=before.pttl-(Date.now()-before.capturedAt);
    check(remaining>0,'STALE_KEY');
    x={...x,ttlMs:remaining};
  }
  const tx=client.multi();
  tx[command](...args);
  if(x.ttlMs && !['set','update','expire'].includes(x.op)) tx.pexpire(x.key,x.ttlMs);
  const started=Date.now();
  const replies=await call('exec',tx,item);
  if (replies===null) { item.outcome='NOT_APPLIED'; throw new DataError('WATCH_CONFLICT','FAILED'); }
  item.outcome='EXECUTED';
  if (replies.some(([err])=>err)) { item.outcome=replies.length>1?'POSSIBLY_PARTIAL':'REJECTED'; throw new DataError('EXEC_ERROR','FAILED'); }
  const value=replies[0][1];
  const after=await snapshot(call,x,cap);
  let actual=after.value;
  if (after.type==='zset' && ['zadd','zrem'].includes(x.op)) actual=actual.map((v,i)=>i%2?Number(v):v);
  const reset=x.op==='persist' || ['set','update'].includes(x.op) && !x.keepTTL;
  const target=x.ttlMs ?? (reset || before.pttl<0?-1:before.pttl);
  const elapsed=after.capturedAt-(x.ttlMs?started:before.capturedAt);
  const ttlOk=after.type==='none'?after.pttl===-2:target===-1?after.pttl===-1:
    after.pttl>=0 && after.pttl<=target+100 && after.pttl>=target-elapsed-100;
  if(after.type!==expectType || !isDeepStrictEqual(actual,expected) || !ttlOk) throw new DataError('VERIFY_FAILED','FAILED');
  item.outcome='VERIFIED';
  const info=s=>({node:s.node,db:s.db,type:s.type,pttl:s.pttl,capturedAt:s.capturedAt});
  return {value,verified:true,before:info(before),after:info(after)};
}
async function execute(plan,audit,factory=redisClient,saveBefore) {
  const {timeout,totalTimeout,nodes,items,cap}=plan;
  const deadline=performance.now()+totalTimeout;
  const results=[], statuses=audit.items=[];
  let stop=false;
  for(const [i,x] of items.entries()) {
    const item={index:i,op:x.op,node:x.node,db:x.db,status:'SKIPPED'};
    if(x.positions) item.positions=x.positions;
    statuses.push(item);
    if(audit.dry_run || stop) {
      if(audit.dry_run) item.status='PREVIEW';
      results.push({...item}); continue;
    }
    let client;
    async function call(method,...args) {
      const left=deadline-performance.now();
      if(left<=0) throw new DataError('TOTAL_TIMEOUT','FAILED');
      const expired=()=>new DataError(left<=timeout?'TOTAL_TIMEOUT':'TIMEOUT','FAILED');
      let timer;
      try {
        if(method==='exec') item.outcome='UNKNOWN';
        const request=method==='exec'?args[0].exec():client[method](...args);
        return await Promise.race([request,new Promise((_,reject)=>{
          timer=setTimeout(()=>reject(expired()),Math.min(left,timeout));
        })]);
      } finally { clearTimeout(timer); }
    }
    try {
      client=factory(redisOptions(nodes[x.node-1],timeout));
      client.on('error',()=>{});
      await call('connect');
      if(x.db!==0) check(await call('select',x.db)==='OK','DB_SELECT_FAILED');
      const data=x.write?await write(call,client,x,cap,item,saveBefore):await read(call,x,cap);
      item.status='SUCCEEDED';
      results.push({...item,...data});
    } catch(e) {
      item.status='FAILED';
      item.error=e instanceof DataError?e.message:/^WRONGTYPE/.test(e.message)?'WRONGTYPE':'REDIS_FAILED';
      if(item.outcome==='UNKNOWN') item.error='WRITE_UNKNOWN';
      if(x.write && !item.outcome) item.outcome='NOT_SENT';
      if(x.write || performance.now()>=deadline) stop=true;
      results.push({...item});
    } finally { client?.disconnect(); }
  }
  if(statuses.some(i=>i.status==='FAILED')) {
    audit.status=statuses.some(i=>i.status==='SUCCEEDED')?'PARTIAL':'FAILED';
    audit.error=statuses.find(i=>i.status==='FAILED').error;
  }
  return {items:results};
}
module.exports={execute};
