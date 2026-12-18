'use strict';
const {createHash} = require('node:crypto');
const {targets} = require('./config');
const {check, DataError} = require('./mysql-plan');
const business = require('./redis-business');

// No passthrough Redis commands. Each action has a closed set of input properties.
const specs = {
  ping:'', get:'', mget:'keys', set:'value mode keepTTL', update:'value keepTTL',
  del:'', delete:'', exists:'', type:'', ttl:'', pttl:'', expire:'', persist:'', scan:'prefix cursor skip limit',
  hget:'field', hset:'field value', hdel:'field', hgetall:'offset limit', hexists:'field', hlen:'',
  sadd:'member', srem:'member', smembers:'offset limit', sismember:'member', scard:'',
  lpush:'value', rpush:'value', lrange:'offset limit', llen:'', lrem:'value count',
  zadd:'member score', zrem:'member', zrange:'offset limit', zscore:'member', zcard:''
};
const changes = new Set('set update del delete expire persist hset hdel sadd srem lpush rpush lrem zadd zrem'.split(' '));
const creates = new Set('set update hset sadd lpush rpush zadd'.split(' '));
const commands = [...Object.keys(specs),'batch'];
const fingerprint = text => createHash('sha256').update(text).digest('hex').slice(0,20);
function obj(x, keys) {
  check(x && typeof x === 'object' && !Array.isArray(x) && Object.keys(x).every(k=>keys.includes(k)), 'INVALID_INPUT');
}
function integer(n,min,max) { check(Number.isSafeInteger(n) && n>=min && n<=max,'INVALID_LIMIT'); return n; }
function text(s,max=512) {
  check(typeof s==='string' && s.length && s.isWellFormed() && Buffer.byteLength(s)<=max && !/[\x00-\x1f\x7f]/.test(s),'INVALID_TEXT');
  return s;
}
function literal(s) { check(!/[?*\[\]\\]/.test(text(s)), 'LITERAL_KEY_REQUIRED'); return s; }
function serialize(value, codec) {
  check(value !== undefined,'VALUE_REQUIRED');
  let wire;
  if (codec==='business') {
    try { wire = business.encodeBusiness(value); } catch { throw new DataError('UNSUPPORTED_BUSINESS_VALUE'); }
  }
  else if (codec==='json') wire = JSON.stringify(value);
  else {
    check(typeof value==='string' || Number.isFinite(value),'INVALID_VALUE');
    wire = String(value);
  }
  check(typeof wire==='string' && wire.isWellFormed() && Buffer.byteLength(wire)<=65536,'INVALID_VALUE');
  return wire;
}
function authorize(env,node,db,key) {
  const csv = s => (s||'').split(',').map(x=>x.trim()).filter(Boolean);
  check(env.DATA_ENVIRONMENT==='market-admin-test' && env.DATA_REDIS_WRITE==='true','WRITE_DISABLED');
  check(csv(env.DATA_REDIS_WRITE_NODES).includes(String(node)), 'NODE_DENIED');
  check(csv(env.DATA_REDIS_WRITE_DBS).includes(String(db)), 'DB_DENIED');
  const prefixes = csv(env.DATA_REDIS_WRITE_PREFIXES);
  prefixes.forEach(literal);
  check(prefixes.some(p=>key.startsWith(p)),'PREFIX_DENIED');
}
function plan(action,input,{env,timeout},audit) {
  check(commands.includes(action),'INVALID_COMMAND');
  const nodes = targets('redis',env).nodes;
  check(nodes?.length,'REDIS_CONFIG_MISSING');
  const max = integer(Number(env.DATA_REDIS_MAX_OPS || 50),1,500);
  const cap = integer(Number(env.DATA_REDIS_MAX_ITEMS || 200),1,2000);
  const totalTimeout = integer(Number(env.DATA_REDIS_TOTAL_TIMEOUT_MS || 60000),100,600000);
  const items = [], seen = new Map();
  let cost = 0;
  function add(op,x) {
    check(typeof op==='string' && Object.hasOwn(specs,op),'INVALID_COMMAND');
    const write = changes.has(op), create = creates.has(op);
    const fields = specs[op].split(' ').filter(Boolean);
    const keyed = !['scan','ping','mget'].includes(op);
    obj(x,['node','db',...fields,...(keyed?['key']:[]),...(keyed || op==='mget'?['codec']:[]),
      ...(create || op==='expire'?['ttlMs']:[]),...(create && !['set','update'].includes(op)?['createOnly']:[])]);
    const {node,db=0,codec='raw',ttlMs,createOnly=false,keepTTL=false,mode=op==='update'?'XX':undefined} = x;
    check(['raw','json','business'].includes(codec));
    integer(db,0,65535);
    check(typeof keepTTL==='boolean' && typeof createOnly==='boolean' && !(keepTTL && ttlMs!==undefined));
    if (mode!==undefined) check(['NX','XX'].includes(mode));
    if (ttlMs!==undefined || op==='expire') integer(ttlMs,1,315360000000);
    const mapped = typeof x.key==='object' && x.key!==null;
    function resolve(k) {
      if (typeof k==='string') return literal(k);
      obj(k,['prefix','parts']);
      check(node==='auto' && db===0,'BUSINESS_DB_REQUIRED');
      try { return literal(business.businessKey(k.prefix,k.parts)); }
      catch { throw new DataError('INVALID_BUSINESS_KEY'); }
    }
    let keys;
    if (op==='mget') {
      check(Array.isArray(x.keys) && x.keys.length && x.keys.length<=max,'OP_LIMIT');
      keys = x.keys.map(resolve);
    } else if (keyed) keys = [resolve(x.key)];
    if (node==='auto') {
      check(keys && db===0,'BUSINESS_DB_REQUIRED');
      const labels=nodes.map(n=>`${n.host}:${n.port}`);
      check(new Set(labels).size===nodes.length && labels.join('|')===env.REDIS_SERVERS,'ROUTE_UNAVAILABLE');
    }
    if (mapped && write && (fields.includes('value') || fields.includes('member'))) check(codec==='business','BUSINESS_CODEC_REQUIRED');
    const args = {op,db,write,codec,ttlMs,mode,keepTTL,createOnly};
    if (fields.includes('field')) args.field = text(x.field);
    if (fields.includes('value') || fields.includes('member')) args.wire = serialize(fields.includes('member')?x.member:x.value,codec);
    if (op==='zadd') { check(Number.isFinite(x.score)); args.score=x.score; }
    if (op==='lrem') args.count=integer(x.count===undefined?1:x.count,-cap,cap);
    if (fields.includes('limit')) args.limit=integer(x.limit===undefined?Math.min(50,cap):x.limit,1,cap);
    if (fields.includes('offset')) args.offset=integer(x.offset===undefined?0:x.offset,0,1000000);
    if (op==='scan') {
      args.prefix=literal(x.prefix);
      args.cursor=x.cursor===undefined?'0':x.cursor;
      check(typeof args.cursor==='string' && /^\d{1,20}$/.test(args.cursor));
      args.skip=integer(x.skip===undefined?0:x.skip,0,1000000);
    }
    function push(index,group,positions) {
      integer(index,1,nodes.length);
      cost+=group?.length || 1;
      check(cost<=max,'OP_LIMIT');
      if (write) {
        authorize(env,index,db,group[0]);
        const prior=seen.get(group[0]);
        check(!prior || prior===index,'MULTI_NODE_WRITE_DENIED');
        seen.set(group[0],index);
      }
      items.push({...args,node:index,key:group?.[0],keys:group,positions});
    }
    if (node==='auto') {
      const groups=new Map();
      keys.forEach((k,i)=>{
        let index;
        try { index=business.route(k,nodes); } catch { throw new DataError('ROUTE_UNAVAILABLE'); }
        if (!groups.has(index)) groups.set(index,[]);
        groups.get(index).push(i);
      });
      for (const [index,positions] of groups) push(index,positions.map(i=>keys[i]),positions);
    } else if (node==='all') {
      check(!write,'MULTI_NODE_WRITE_DENIED');
      nodes.forEach((_,i)=>push(i+1,keys));
    } else push(node,keys);
  }
  if (action==='batch') {
    obj(input,['steps']);
    check(Array.isArray(input.steps) && input.steps.length && input.steps.length<=max,'OP_LIMIT');
    for (const step of input.steps) {
      check(step && typeof step==='object');
      const {op,...rest}=step;
      add(op,rest);
    }
  } else add(action,input);
  audit.objects=items.map(({op,node,db,keys,prefix})=>({op,node,db,key_ids:(keys || (prefix?[prefix]:[])).map(fingerprint)}));
  audit.atomic=false;
  if (items.some(i=>i.write)) audit.retryable=false;
  return {items,nodes,timeout,totalTimeout,cap};
}
module.exports={plan,commands};
