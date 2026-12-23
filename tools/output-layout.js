'use strict';
// Naming and identity policy only. No filesystem or registry access during planning.
const crypto = require('node:crypto');
const path = require('node:path');
const categories = Object.freeze({requirement:'01-需求测试', special:'02-专项测试', data:'03-测试数据', analysis:'04-需求分析', archive:'99-历史归档'});
const areas = Object.freeze({docs:'01-需求文档', analysis:'01-需求文档/工作流资料', cases:'02-测试用例', runs:'03-执行记录', reports:'04-测试报告'});
const legacy = Object.freeze({docs:'01-requirement',analysis:'02-analysis',cases:'03-cases',runs:'04-runs',reports:'05-report'});
const hash = value => crypto.createHash('sha256').update(value).digest('hex').slice(0,10);
function safe(value, limit=65) {
  let name = String(value || '').normalize('NFC').replace(/[<>:"/\\|?*\x00-\x1f\x7f]+/g,'_').replace(/\s+/gu,' ').trim();
  name = name.slice(0,limit).replace(/[\uD800-\uDBFF]$/u,'').replace(/^[. ]+|[. ]+$/g,'');
  if (/^(?:con|prn|aux|nul|conin\$|conout\$|com[1-9¹²³]|lpt[1-9¹²³]) *(?:\.|$)/i.test(name)) name = '_'+name;
  return name || '未命名';
}
function identity(value) {
  const text = String(value || '').trim().replace(/^["'“<]|["'”>]$/g,'');
  if (/^\d{19}$/.test(text)) return 'TAPD-'+text;
  if (/^(?:TAPD-\d+|DING-[a-zA-Z0-9_-]+)$/.test(text)) return text;
  let url;
  try { url = new URL(text); } catch { return null; }
  if (!/^https?:$/.test(url.protocol)) return null;
  if (/^(?:alidocs|docs)\.dingtalk\.com$/i.test(url.hostname)) {
    const node = url.pathname.match(/^\/(?:i\/)?nodes\/([A-Za-z0-9_-]+)(?:\/|$)/i);
    return node ? 'DING-'+node[1] : null;
  }
  if (!/(^|\.)tapd\.cn$/i.test(url.hostname)) return null;
  const id = url.searchParams.get('dialog_preview_id')?.match(/^story_(\d+)$/i)?.[1]
    || url.searchParams.get('story_id')?.match(/^\d+$/)?.[0]
    || url.pathname.match(/\/(?:stor(?:y|ies)\/(?:view|detail)\/|story_id\/|story_|stories\/)(\d+)(?:\/|$)/i)?.[1];
  if (!id) return null;
  const workspace = url.pathname.match(/^\/(?:tapd_fe\/)?(\d{8})\//i)?.[1];
  if (!workspace && id.length<=9) return null;
  return 'TAPD-'+(workspace && id.length<=9 ? '11'+workspace+id.padStart(9,'0') : id);
}
function internalSource(ref) {
  if (/^output[\\/]/i.test(ref)) return false;
  return /(?:^|[\\/])(?:test|tests|test-[^\\/]*|navigation-guard|output-internal|[^\\/]*-tests|[^\\/]*-smoke)(?:[\\/]|$)/i.test(ref) ||
    /(?:^|[\\/])\.test-workbench[\\/](?:v4-lifecycle|[^\\/]+-test)-[^\\/]+(?:[\\/]|$)/i.test(ref);
}
function categoryFor(input) {
  const category = input.category;
  if (category === 'internal' || Object.hasOwn(categories,category)) return category;
  if (category) {
    const name = Object.keys(categories).find(k=>categories[k]===category);
    if (!name) throw Error('OUTPUT_CATEGORY_INVALID');
    return name;
  }
  if (/^LOCAL-(?:layout|self-?test|fixture|framework-test)-/i.test(input.key || '') ||
      /(?:框架自测|目录版本隔离自测|^自测[：:_ -])/.test(input.title || '') ||
      /^https?:\/\/(?:[^/]+\.)?example\.(?:test|invalid)(?:[/:]|$)/i.test(input.url || '')) return 'internal';
  return 'requirement';
}
function identifiers({key,url,aliases=[]}={}) {
  if (!Array.isArray(aliases)) throw Error('OUTPUT_ALIASES_INVALID');
  if (key!=null && (typeof key!=='string' || !key.trim())) throw Error('OUTPUT_KEY_INVALID');
  if (url!=null && typeof url!=='string') throw Error('OUTPUT_ALIAS_INVALID');
  return [...new Set([key,url,...aliases].filter(Boolean).map(value=>{
    if (typeof value!=='string') throw Error('OUTPUT_ALIAS_INVALID');
    return identity(value) || value.trim();
  }).filter(Boolean))];
}
// Short numbers are display hints, not globally unique across workspaces.
const isShort = id => /^(?:TAPD-)?\d{1,9}$/.test(id);
function associationIds(input) {
  return identifiers(input).filter(id=>!isShort(id));
}
function validateAssociation(ids) {
  if (new Set(ids.filter(id=>/^TAPD-\d{10,}$/.test(id))).size>1) throw Error('OUTPUT_ASSOCIATION_AMBIGUOUS');
}
function normalize(input={}) {
  const category = categoryFor(input), ids = identifiers(input);
  validateAssociation(ids);
  const supplied=input.key?.trim();
  const strong=ids.filter(id=>!isShort(id));
  const key = (supplied && !isShort(supplied) && (identity(supplied) || supplied)) ||
    strong.find(id=>identity(id)) || 'LOCAL-'+hash(String(strong[0] || ids[0] || input.title || '未归属'));
  if (typeof key!=='string' || !key.trim() || ['__proto__','constructor','prototype'].includes(key)) throw Error('OUTPUT_KEY_INVALID');
  const aliases = ids.filter(x=>x!==key);
  const url = input.url?.trim() || null;
  const sources=[url,input.key,...(input.aliases || [])].filter(Boolean).map(v=>v.trim().replace(/^["'“<]|["'”>]$/g,''));
  const sourceUrls=[...new Set(sources.filter(v=>/^https?:\/\//i.test(v)))];
  const title = String(input.title || '').trim() || key;
  return {key,title,url,category,aliases,sourceUrls};
}
function nameFor(item) {
  const ids=identifiers(item);
  const tapd = ids.find(id=>/^TAPD-\d{10,}$/.test(id)) || ids.find(id=>/^TAPD-\d+$/.test(id));
  const short = tapd ? String(Number(tapd.slice(5).slice(-9))) : '';
  let title = item.title.replace(/^#+\s*/,'').replace(/\s+/gu,' ').trim();
  if (tapd) title = title.replace(new RegExp(`^(?:TAPD[-_ :：]*)?(?:${tapd.slice(5)}|${short})(?:$|[\\s_：:丨|–—-]+)`,'i'),'');
  for (const id of ids) {
    if (!/^(?:DING|LOCAL)-/.test(id)) continue;
    for (const token of id.startsWith('DING-') ? [id,id.slice(5)] : [id]) {
      if (!title.startsWith(token)) continue;
      const rest=title.slice(token.length);
      if (!rest || /^[\s_：:丨|–—-]/.test(rest)) title=rest.replace(/^[\s_：:丨|–—-]+/,'');
      break;
    }
  }
  if (identity(title) || /^["'“<]?https?:\/\//i.test(title)) title='';
  title=title.replace(/^(?:DING|LOCAL|TAPD)[\s_：:丨|–—-]+/i,'');
  return (short ? short+'_' : '') + safe(title || '未命名需求',40);
}
function planItem(input={}, occupied=new Set()) {
  const item = normalize(input);
  const raw = input.createdAt ?? new Date();
  // Inputs without a zone refer to the project business calendar, not the host timezone.
  const local = typeof raw==='string' && /^\d{4}-\d\d-\d\d(?:[T ]\d\d:\d\d(?::\d\d(?:\.\d+)?)?)?$/.test(raw);
  const date = new Date(local ? (raw.length===10 ? raw+'T00:00:00' : raw.replace(' ','T'))+'+08:00' : raw);
  if (!Number.isFinite(date.valueOf())) throw Error('OUTPUT_DATE_INVALID');
  item.createdAt = date.toISOString();
  item.month = new Date(date.valueOf()+8*3600000).toISOString().slice(0,7);
  const parent = item.category==='internal' ? '.test-workbench/output-internal' :
    path.posix.join('output',categories[item.category],item.category==='requirement' ? item.month : '');
  const name = nameFor(item);
  const taken = new Set([...occupied].map(v=>String(v).replace(/\\/g,'/').replace(/\/$/,'').normalize('NFC').toLowerCase()));
  let directory = parent+'/'+name;
  for(let i=2; taken.has(directory.toLowerCase()); i++) directory = parent+'/'+name+'_'+i;
  return {...item,directory};
}
module.exports={categories,areas,legacy,safe,identity,internalSource,normalize,identifiers,associationIds,validateAssociation,planItem};
