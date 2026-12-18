'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {run}=require('../tools/data-cli');
const {targets}=require('../tools/data/config');
const {plan}=require('../tools/data/redis-plan');
const {execute}=require('../tools/data/redis');
const env={REDIS_SERVERS:'a.invalid:6379|b.invalid:6380',REDIS_PASS:'hidden-pass',DATA_ENVIRONMENT:'market-admin-test',
  DATA_REDIS_WRITE:'true',DATA_REDIS_WRITE_NODES:'1,2',DATA_REDIS_WRITE_DBS:'0,3',DATA_REDIS_WRITE_PREFIXES:'probe:',DATA_TIMEOUT_MS:'100'};
const target={node:1,key:'probe:one'};
function fixture(t,overrides={}) {
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'redis-cli-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const config={...env,...overrides};
  fs.writeFileSync(path.join(root,'.env'),Object.entries(config).map(([k,v])=>`${k}=${v}`).join('\n'));
  const data=new Map(),log=[];
  const f={data,log,now:0,closed:0};
  function connect(options) {
    assert.equal(options.password,'hidden-pass'); assert.equal(options.retryStrategy(),null);
    const host=options.host;
    let db=0;
    const key=k=>[host,db,k].join('/');
    const get=k=>{const r=data.get(key(k));if(r && r.end<=f.now)data.delete(key(k));return data.get(key(k));};
    function command(op,k,...args) {
      log.push(op);
      if(op==='select'){db=k;return 'OK';}
      if(op==='ping') return 'PONG';
      if(op==='scan')return ['0',['probe:a','probe:b','probe:c']];
      if(op==='mget')return [k,...args].map(k=>get(k)?.v??null);
      const r=get(k),v=r?.v,a=args[0],b=args[1];
      const store=(type,value,end=Infinity)=>data.set(key(k),{type,v:value,end});
      switch(op){
        case 'watch':return 'OK';
        case 'type':return r?.type||'none';
        case 'exists':return Number(!!r);
        case 'pttl':case 'ttl':return !r?-2:r.end===Infinity?-1:op==='ttl'?Math.floor((r.end-f.now)/1000):r.end-f.now;
        case 'strlen':return v.length;
        case 'get':if(r && r.type!=='string')throw Error('WRONGTYPE hidden-value');return v??null;
        case 'dumpBuffer':return Buffer.from('private-snapshot');
        case 'set':store('string',a,args.includes('PX')?f.now+args[args.indexOf('PX')+1]:args.includes('KEEPTTL')?r?.end:Infinity);return 'OK';
        case 'pexpire':if(!r)return 0;r.end=f.now+a;return 1;
        case 'persist':if(!r)return 0;r.end=Infinity;return 1;
        case 'del':return Number(data.delete(key(k)));
        case 'hgetall':return {...v};
        case 'hlen':return Object.keys(v||{}).length;
        case 'hset':store('hash',{...v,[a]:b},r?.end);return 1;
        case 'hget':return v?.[a]??null;
        case 'hexists':return Number(Object.hasOwn(v||{},a));
        case 'hdel':delete v[a];if(!Object.keys(v).length)data.delete(key(k));return 1;
        case 'sadd':store('set',[...new Set([...(v||[]),a])],r?.end);return 1;
        case 'srem':case 'zrem':if(r)data.delete(key(k));return 1;
        case 'smembers':return [...(v||[])];
        case 'sismember':return Number(v?.includes(a));
        case 'scard':case 'llen':return v?.length||0;
        case 'lpush':case 'rpush':store('list',op==='lpush'?[a,...(v||[])]:[...(v||[]),a],r?.end);return get(k).v.length;
        case 'lrem':v.splice(v.indexOf(b),1);return 1;
        case 'lrange':return (v||[]).slice(a,b+1);
        case 'zadd':store('zset',[b,String(a)],r?.end);return 1;
        case 'zrange':return v||[];
        case 'zscore':return v?.[1];
        case 'zcard':return (v||[]).length/2;
        default:throw Error('unexpected command');
      }
    }
    return new Proxy({on(){},connect(){log.push('connect');},disconnect(){f.closed++;},multi(){
      const queue=[];
      return new Proxy({async exec(){log.push('exec');if(f.conflict)return null;
        if(host===f.timeoutHost)return new Promise(()=>{});
        return queue.map(args=>[null,command(...args)]);
      }},{get(o,k){return o[k]||((...args)=>queue.push([k,...args]));}});
    }},{get(o,k){return o[k]||((...args)=>command(k,...args));}});
  }
  f.connect=connect;
  f.call=async(action,input,dry=false)=>{
    fs.writeFileSync(path.join(root,'r.json'),JSON.stringify(input));
    const result=await run(['redis',action,'--input','r.json',...(dry?['--dry-run']:[])],root,connect);
    const audit=fs.readFileSync(path.join(root,result.evidence),'utf8');
    assert.doesNotMatch(audit,/probe:|hidden-|\.invalid|private-snapshot/);
    assert.equal(JSON.parse(audit).status,result.status);
    return result;
  };
  f.one=async(op,extra={})=>{
    const r=await f.call(op,{...target,...extra});
    assert.equal(r.status,'SUCCEEDED',JSON.stringify(r));return r.result.items[0].value;
  };
  return f;
}
test('Redis pipe/comma profiles, process isolation, multi-node physical DB selection',async t=>{
  const alternate=env.REDIS_SERVERS.replace('|',',');
  assert.deepEqual(targets('redis',env),targets('redis',{...env,REDIS_SERVERS:alternate}));
  assert.throws(()=>targets('redis',{REDIS_SERVERS:'a:1||b:2'}));
  const saved=process.env.REDIS_SERVERS;
  try {
    process.env.REDIS_SERVERS='untrusted.invalid:1';
    const f=fixture(t);
    const r=await f.call('ping',{node:'all',db:3});
    assert.deepEqual(r.result.items.map(i=>i.value),['PONG','PONG']);
    assert.equal(f.log.filter(x=>x==='select').length,2);
    assert.equal(f.closed,2);
  } finally {if(saved===undefined)delete process.env.REDIS_SERVERS;else process.env.REDIS_SERVERS=saved;}
});
test('String, NX/XX, mget, DEL, TTL retention, persist, expiry and missing keys',async t=>{
  const f=fixture(t);
  assert.equal(await f.one('get'),null);
  assert.equal(await f.one('update',{value:'no'}),null);
  assert.equal(await f.one('set',{mode:'NX',value:12,ttlMs:4000}),'OK');
  assert.equal(await f.one('set',{mode:'NX',value:'no'}),null);
  assert.equal(await f.one('ttl'),4);
  await f.one('update',{value:'b',keepTTL:true});
  const remaining=await f.one('pttl');assert.ok(remaining<=4000 && remaining>3900);
  assert.deepEqual((await f.call('mget',{node:1,keys:[target.key,'probe:two']})).result.items[0].value,['b',null]);
  await f.one('persist');assert.equal(await f.one('pttl'),-1);
  await f.one('expire',{ttlMs:100});f.now=101;
  assert.equal(await f.one('exists'),0);assert.equal(await f.one('ttl'),-2);
  await f.one('set',{value:'again'});assert.equal(await f.one('delete'),1);
});
test('Hash, mismatched type, JSON and sensitive fields',async t=>{
  const f=fixture(t);
  await f.one('hset',{field:'token',value:'hidden-value',ttlMs:3000});
  assert.equal(await f.one('type'),'hash');assert.equal(await f.one('hexists',{field:'token'}),1);
  assert.equal(await f.one('hget',{field:'token'}),'[REDACTED]');
  assert.deepEqual(await f.one('hgetall'),{token:'[REDACTED]'});
  assert.equal((await f.call('get',target)).error,'WRONGTYPE');
  assert.equal((await f.call('set',{...target,value:'no'})).error,'WRONGTYPE');
  await f.one('hdel',{field:'token'});
  await f.one('set',{value:{n:2,password:'hidden-value'},codec:'json'});
  assert.deepEqual(await f.one('get',{codec:'json'}),{n:2,password:'[REDACTED]'});
});
test('Set, List, ZSet read/write, ranges and cardinality',async t=>{
  const {one}=fixture(t);
  await one('sadd',{member:'x'});assert.equal(await one('scard'),1);
  assert.deepEqual(await one('smembers'),['x']);assert.equal(await one('sismember',{member:'x'}),1);
  await one('srem',{member:'x'});
  await one('lpush',{value:'a'});await one('rpush',{value:'b'});
  assert.deepEqual(await one('lrange'),['a','b']);await one('lrem',{value:'a'});assert.equal(await one('llen'),1);
  await one('del');await one('zadd',{member:'x',score:2.5});assert.equal(await one('zcard'),1);
  assert.deepEqual(await one('zrange'),[{member:'x',score:'2.5'}]);assert.equal(await one('zscore',{member:'x'}),'2.5');await one('zrem',{member:'x'});
});
test('SCAN count hint cannot truncate cursor page silently',async t=>{
  const f=fixture(t), input={node:1,prefix:'probe:',limit:2};
  const first=(await f.call('scan',input)).result.items[0];
  assert.equal(first.truncated,true);assert.equal(first.value.length,2);
  const last=(await f.call('scan',{...input,...first.next})).result.items[0];
  assert.deepEqual(last.value,['probe:c']);assert.equal(last.truncated,false);
});
test('Redis closed schema, prefix/node/db policy, operation cap, no fanout or raw commands',async t=>{
  const f=fixture(t,{DATA_REDIS_MAX_OPS:'2'});
  for(const input of [{node:3},{db:1},{key:'other:x'},{key:'probe:*'},{key:'probe:?'},{node:'all'},{command:'flushdb'},{lua:'x'}])
    assert.equal((await f.call('del',{...target,...input})).status,'DENIED');
  for(const op of ['keys','flushdb','flushall','eval','raw'])assert.equal((await f.call(op,target)).status,'DENIED');
  assert.equal((await f.call('batch',{steps:[1,2].map(node=>({op:'del',...target,node}))})).error,'MULTI_NODE_WRITE_DENIED');
  assert.equal((await f.call('mget',{node:1,keys:['a','b','c']})).error,'OP_LIMIT');
  assert.equal((await f.call('set',{...target,value:'hidden-value'},true)).result.items[0].status,'PREVIEW');
  assert.equal(f.log.length,0);
  assert.equal((await fixture(t,{DATA_REDIS_WRITE:''}).call('del',target)).error,'WRITE_DISABLED');
  assert.equal((await fixture(t,{REDIS_SERVERS:'a:1,b:2'}).call('del',{...target,node:'auto'})).error,'ROUTE_UNAVAILABLE');
});
test('Redis EXEC loss: partial success, no replay and remaining steps skipped',async t=>{
  const f=fixture(t);f.timeoutHost='b.invalid';
  const r=await f.call('batch',{steps:[1,2,3].map(n=>({op:'set',node:n===2?2:1,key:'probe:'+n,value:'x'}))});
  assert.equal(r.status,'PARTIAL');assert.equal(r.retryable,false);
  assert.deepEqual(r.items.map(i=>i.status),['SUCCEEDED','FAILED','SKIPPED']);
  assert.equal(r.items[1].error,'WRITE_UNKNOWN');assert.equal(f.closed,2);
  assert.equal(f.log.filter(x=>x==='exec').length,2);
});
test('CLI routes default business keys once, encodes Jackson strings and correlates sharded MGET',async t=>{
  const f=fixture(t,{REDIS_SERVERS:'a.invalid:7001|b.invalid:7002|c.invalid:7003',DATA_REDIS_WRITE_NODES:'1,2,3',DATA_REDIS_WRITE_PREFIXES:'ABC'});
  const keys=[['alpha','42'],[],['中文','x']].map(parts=>({prefix:'ABC',parts}));
  const r=await f.call('batch',{steps:keys.map((key,n)=>({op:'set',node:'auto',key,codec:'business',value:'v'+n,ttlMs:3000}))});
  assert.equal(r.status,'SUCCEEDED');assert.deepEqual(r.items.map(i=>i.node),[3,2,1]);
  assert.equal(f.data.size,3);assert.equal(f.data.get('c.invalid/0/ABC2c/XX+2wA6').v,'"v0"');
  const result=await f.call('mget',{node:'auto',keys:[...keys,keys[0]],codec:'business'});
  assert.deepEqual(result.result.items.map(i=>[i.positions,i.value]),[[[0,3],['v0','v0']],[[1],['v1']],[[2],['v2']]]);
  assert.equal((await f.call('get',{node:'auto',db:4,key:keys[0]})).error,'BUSINESS_DB_REQUIRED');
  assert.equal((await f.call('set',{node:'auto',key:keys[0],value:'x'})).error,'BUSINESS_CODEC_REQUIRED');
});

test('Redis write settings and endpoints cannot be inherited from process variables',async t=>{
  const saved=process.env.DATA_REDIS_WRITE;
  try {
    process.env.DATA_REDIS_WRITE='true';
    const f=fixture(t,{DATA_REDIS_WRITE:''});
    assert.equal((await f.call('set',{...target,value:'x'})).error,'WRITE_DISABLED');
    const missing=fixture(t,{REDIS_SERVERS:''});
    assert.equal((await missing.call('ping',{node:1})).error,'REDIS_CONFIG_MISSING');
    assert.deepEqual(f.log,[]);assert.deepEqual(missing.log,[]);
  } finally {if(saved===undefined)delete process.env.DATA_REDIS_WRITE;else process.env.DATA_REDIS_WRITE=saved;}
});

test('Redis WATCH conflict and private restore callback retain exact pre-image',async t=>{
  const f=fixture(t);await f.one('set',{value:'before',ttlMs:3000});f.conflict=true;
  const audit={}, prepared=plan('del',target,{env,timeout:100},audit);
  let saved;
  const output=await execute(prepared,audit,f.connect,s=>{saved=s;});
  assert.equal(saved.dump.toString(),'private-snapshot');assert.equal(saved.value,'before');assert.equal(saved.pttl,3000);
  assert.equal(output.items[0].error,'WATCH_CONFLICT');assert.doesNotMatch(JSON.stringify(output),/private-snapshot|"before"/);
  assert.equal(await f.one('get'),'before');
});
