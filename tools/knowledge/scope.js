'use strict';

// Routing hints, never assertions. Aliases describe entry points, not business ownership.
const modules = {
  control: ['管控','datacontrol','自动暂停','自动删除','暂停删除','配置自动执行任务','ttautopausedeleterule','单书剧调价','预估roi刷新'],
  'batch-creation': ['批创','批量创建','批量投放','素材起量','圈素材','素材圈选','优质素材圈选','半自动书单','自动剧单','书单发起','自动投放','视频号加热订单','智擎版自动','新媒体短篇接入微信','std_auto'],
  dashboard: ['看板','报表','投放过程管理','消耗top10','盯盘管理','关键行为率','关键行为指标','项目列表书名'],
  material: ['素材管理','素材审核','审核素材','外采素材','素材上传','上传素材','素材推送','三方素材','素材排行','素材池','视频上传'],
  asset: ['资产管理','资产导入','导入资产','app导入','账户授权','账号授权','账户资产','账户同步','书单上传','剧单上传','上传书单','上传剧单'],
  ai: ['问数','智能体评测','智能体测试','agent评测','agent测试','ai评测','ai测试','模型评分','judge评分','ai数分'],
};
const platforms = {
  bytedance:['字节','头条','巨量引擎'], kuaishou:['快手','磁力引擎'],
  gdt:['广点通','腾讯广告'], bilibili:['哔哩哔哩','b站'], baidu:['百度'],
};
const business = {
  cltmain:['客户端付费小说'], cltplay:['客户端付费短剧'], syhplay:['客户端免费短剧'],
  cpsdy:['头条端原生付费'], cpsdyfree:['头条端原生免费'], xmtplay:['新媒体短剧'],
  cpsvideomf:['新媒体免费短剧'], cpsfree:['新媒体免费小说'], cpsshort:['新媒体短篇'],
};
const features = {
  automatic:['自动暂停','自动删除','自动执行任务','暂停删除','ttautopausedeleterule','窗口累计消耗'],
  datacontrol:['datacontrol','广告管控','素材管控','项目管控','广告组管控'],
  preRoi:['当日预估roi','预估roi','单书剧','clientrefreshpreroi'],
  selection:['圈素材','圈选','素材分配'], review:['素材审核','外采素材'], upload:['素材上传','上传素材'],
  ranking:['排行榜','三方素材'], app:['app资产','app导入'], book:['书单上传','剧单上传','上传书单','上传剧单'],
  behavior:['关键行为'], top:['消耗top10','盯盘管理'], authorization:['账户授权','账号授权','账户同步'],
};
const normalize = s => String(s || '').normalize('NFKC').toLowerCase().replace(/[\s/、·，。:：()（）_\-]+/g,'');
function matches(map, text) {
  const q = normalize(text);
  return Object.keys(map).filter(key => map[key].some(a => q.includes(normalize(a))) ||
    (key!=='ai' && new RegExp(`(?:^|[^a-z])${key}(?![a-z])`, 'i').test(text)));
}
function route(query) {
  const found = matches(modules,query);
  const q = normalize(query);
  if (/r3素材起量/.test(q) && !/数据看板|报表/.test(q)) {
    const i = found.indexOf('dashboard');
    if (i >= 0) found.splice(i,1);
  }
  return {modules:found, media:matches(platforms,query), lines:matches(business,query), features:matches(features,query)};
}
function canonical(dict,v) {
  return Object.keys(dict).find(k => [k,...dict[k]].some(x => normalize(x)===normalize(v))) || v;
}
function classify(path,title) {
  const part = path.split('/')[2] || '';
  let module = path.startsWith('skills/') ? path.split('/')[1].replace(/-testing$/,'') : part.replace(/^dashboards$/,'dashboard').replace(/^assets$/,'asset');
  if (/^batch-creation-testing/.test(part)) module = 'batch-creation';
  if (!modules[module] || module==='asset') {
    if (/material/.test(path)) module='material';
    else if (/account-(assets|authorization)/.test(path)) module='asset';
    else if (/classification/.test(path)) module='other';
    else if (module!=='asset') module='shared';
  }
  const hints = route(title);
  const media = matches(platforms,path);
  if (/pause-delete|sql-selection|client-pre-roi|std-material|r3-material|std-auto-material|free-project-book-name|client-paid-novel/.test(path)) media.push('bytedance');
  if (/client-gdt/.test(path)) media.push('gdt');
  const lines = /client-pre-roi/.test(path) ? ['cltmain','cltplay'] : /single-title-bid/.test(path) ? ['cltmain'] : hints.lines;
  const tags = new Set(hints.features);
  if (/pause-delete|sql-selection/.test(path)) { tags.add('automatic'); tags.delete('datacontrol'); }
  else if (module==='control' && /bytedance|kuaishou|client-pre-roi/.test(path)) tags.add('datacontrol');
  if (/client-pre-roi|single-title-bid/.test(path)) tags.add('preRoi');
  return {module,media:[...new Set(media.length ? media : hints.media)],lines,features:[...tags]};
}
// Migrated from the existing reviewed body hashes, without changing evidence
// or promoting unconfirmed sources. See describe() for the sidecar pin format.
const annotations = {
  'docs/business-knowledge/batch-creation/new-media-short-wechat.md': {media:['bytedance'],lines:['cpsshort']},
  'docs/business-knowledge/batch-creation/semi-auto-launch-testing-experience.md': {media:['bytedance'],lines:['cpsshort'],aliases:['半自动书单发起']},
  'docs/business-knowledge/batch-creation/material-selection-trigger-testing.md': {media:['bytedance'],lines:['cltmain'],features:['selection']},
  'docs/business-knowledge/batch-creation/client-gdt-short-drama.md': {media:['gdt'],lines:['syhplay']},
  'docs/business-knowledge/batch-creation/std-auto-material-selection/backend-analysis.md': {source:'智擎旧版后台静态分析，优先核对素材分配专项的版本边界',features:['selection'],confirmed:false},
  'docs/business-knowledge/batch-creation/std-auto-material-selection/frontend-analysis.md': {features:['selection'],summary:'旧版智擎表单与校验静态线索；仅在圈选配置相关时核对，不代表当前部署。'},
  'docs/business-knowledge/control/kuaishou/README.md': {
    reviewHash:'20839dcc649a0c5601ab8ef537fe50bf48da41df8767115f669bbfbe4b91d7f3',
    source:'本页第5行：公式与阈值审阅纠正（2026-12-08，修订后待重测）',confirmed:false,
    claim:{key:'client.roi.threshold.scale',value:100},
  },
  'docs/business-knowledge/control/bytedance/README.md': {
    reviewHash:'b53d00f68dc2e7ac0e4bd6e5f0f14e025b2dfaeaa9bfb66206cf3e92ad0361b7',
    source:'本页：业务链路与验收范围（历史来源）',confirmed:false,
    claim:{key:'control.log.provesMediaAction',value:false},
  },
  'docs/business-knowledge/dashboards/bytedance/client-dashboard-age.md': {
    reviewHash:'a7e1d3f172d288a9b925fc33284bf7eed649aaea6577fd52d2c287e8a73b0ddd',
    verified:'2026-10-19',source:'本页第5–7行：用户确认及适用看板',
    claim:{key:'drama.age.old.minNaturalDays',value:8},
  },
  'docs/business-knowledge/dashboards/client-key-behavior-metrics.md': {
    claim:{key:'behavior.rate.denominator',value:'active_num'},
    reviewHash:'d57c7a5ec6bdf14a159d63d14590a031f25b734fd34c500063703b0553d1de82',
    verified:'2026-11-03',source:'用户纠正（本页首段）',excludeMedia:['bytedance'],objects:['渠道','项目','广告'],
  },
  'docs/business-knowledge/dashboards/hourly-coverage-testing.md': {
    claim:{key:'dashboard.hourly.required',value:true},
    reviewHash:'7735e5bad0b86ba515ea80f1464dadc92631f15a75d3fe8594d869f4ff3da48f',
    verified:'2026-11-02',source:'本页：来源与适用范围',
  },
  'docs/test-data/dashboards/client-key-behavior.md': {excludeMedia:['bytedance'],objects:['渠道','项目','广告']},
  'docs/test-data/control/datacontrol-kuaishou.md': {objects:['ad_group','广告组','channel','渠道号']},
  'docs/test-data/assets/client-app-import.md': {media:['bytedance'],lines:['cltplay'],summary:'仅客户端付费短剧导入准备方法，其他业务线需重新核对；不是媒体创建验收。'},
};
// Exact structured labels only. Preserve free text and stored workflow revisions.
const objectLabels = {
  project:['项目','projects'], ad_group:['广告组','adgroup'], campaign:['广告计划'],
  ad:['广告'], creative:['广告创意'], material:['素材'], account:['账户'],
};
const actionLabels = {
  filter:['筛选','filtering'], alert_filter:['预警筛选'], notify:['发送通知','send_notification'],
  real_delivery:['真实投放'], pause_delivery:['暂停投放'],
};
function labels(values,dict) {
  if (!Array.isArray(values)) return values;
  return [...new Set(values.map(value=>{
    if (typeof value!=='string') return value;
    const key=value.trim().toLowerCase();
    return Object.keys(dict).find(id=>id===key || dict[id].includes(key)) ?? value;
  }))];
}
const objectTags=values=>labels(values,objectLabels);
const actionTags=values=>labels(values,actionLabels);
module.exports = {objectTags,actionTags,modules,platforms,business,features,normalize,route,canonical,classify,annotations};
