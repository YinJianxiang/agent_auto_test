'use strict';
const {hashDefinition}=require('./common');

const dimensions=['systems','business_lines','pages','roles','media'];
const text=v=>typeof v==='string' && !!v.trim();
const formal=e=>['verified','user-confirmed'].includes(e.status);
function requireScope(scope) {
  if (!scope || Object.keys(scope).some(k=>!dimensions.includes(k)) || dimensions.some(k=>{
    if (k==='media' && scope[k]===undefined) return false;
    return !Array.isArray(scope[k]) || scope[k].some(v=>!text(v));
  })) throw Error('EXPERIENCE_SCOPE_REQUIRED');
}
function within(scope,task) {
  return dimensions.every(k=>!scope[k]?.length || task[k]?.length && task[k].every(v=>scope[k].includes(v)));
}
function overlap(a,b) {
  return dimensions.every(k=>!a[k]?.length || !b[k]?.length || a[k].some(v=>b[k].includes(v)));
}
function expired(e,at=Date.now()) {
  if (e.expires_at===undefined) return false;
  if (!text(e.expires_at) || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?(?:Z|[+-]\d\d:\d\d)$/.test(e.expires_at) || !Number.isFinite(Date.parse(e.expires_at))) throw Error('EXPERIENCE_EXPIRY_INVALID');
  return Date.parse(e.expires_at)<=at;
}

// A local backstop for common accidental disclosures, not a substitute for source review.
const unsafe=[
  /(?:https?|file|mysql|redis):\/\/|[a-z]:[\\/]|(?:^|\s)\/(?:home|users|var|tmp|mnt)\/|\.test-workbench[\\/]|\boutput[\\/]/i,
  /[\w.+-]+@[\w.-]+\.[a-z]+|\b(?:\d{1,3}\.){3}\d{1,3}\b|\d{7,}|\bBearer\s+\S+|-----BEGIN .*PRIVATE KEY/i,
  /(?:密码|账号|账户|凭证|密钥|手机号|业务\s*ID|对象\s*ID|计划\s*ID|项目\s*ID|订单号|cookie|authorization|password|passwd|token|secret|api[_-]?key|username|account|(?:user|project|order|business|account|plan|advertiser|campaign)[_-]?id)\s*["']?\s*(?:[=:]|为|是|\s)\s*["']?[a-z0-9_+/.-]+/i,
  /(?:截图|执行现场|SQL参数|接口响应|测试数据)\s*[:=]|\b(?:insert\s+into|update\s+\w+\s+set|select\s+.+\s+from)\b/i
];
function requireReusable(...values) {
  for (const value of values.flat(Infinity)) {
    if (!text(value) || unsafe.some(re=>re.test(value.normalize('NFKC')))) throw Error('EXPERIENCE_SENSITIVE_CONTENT');
  }
}
function checkContent(e) {
  requireReusable(e.trigger,e.action,e.exceptions,e.original_guidance,Object.values(e.scope),e.review.reviewer,e.review.reason,
    e.limitations??[],e.conflict_key??[],e.review.basis??[]);
}

// Keep comparison operators, signs and decimal points: changing a boundary is not a duplicate.
const norm=s=>s.normalize('NFKC').trim().replace(/\s+/g,' ').replace(/[。!！]+$/u,'');
const sorted=values=>[...new Set(values)].sort();
function similar(a,b) {
  if (Math.min(a.length,b.length)<6) return false;
  const pairs=s=>new Set(Array.from({length:s.length-1},(_,i)=>s.slice(i,i+2)));
  const x=pairs(a), y=pairs(b);
  return 2*[...x].filter(v=>y.has(v)).length/(x.size+y.size)>=0.8;
}
function relation(a,b) {
  if (!overlap(a.scope,b.scope)) return;
  const trigger=norm(a.trigger)===norm(b.trigger) && a.category===b.category;
  const sameRule=norm(a.action)===norm(b.action) && hashDefinition(sorted(a.exceptions.map(norm)))===hashDefinition(sorted(b.exceptions.map(norm)));
  const sameScope=dimensions.every(k=>hashDefinition(sorted(a.scope[k]||[]))===hashDefinition(sorted(b.scope[k]||[])));
  if (trigger && sameRule && sameScope) return 'duplicate';
  if (!sameRule && (trigger || a.conflict_key && b.conflict_key && norm(a.conflict_key)===norm(b.conflict_key))) return 'conflict';
  if (a.category===b.category && (sameRule || similar(norm(a.action),norm(b.action)))) return 'similar';
}
function warnings(entries) {
  const out=[];
  for (let i=0;i<entries.length;i++) for (let j=0;j<i;j++) {
    const a=entries[i], b=entries[j], reason=relation(a,b);
    if (reason) for (const [e,other] of [[a,b],[b,a]]) out.push({id:e.id,version:e.version,reason,related_id:other.id});
  }
  return out;
}
module.exports={requireScope,within,expired,text,formal,requireReusable,checkContent,relation,warnings};
