'use strict';
const fs=require('node:fs');
const path=require('node:path');
const {sha256File,hashDefinition,ROOT}=require('./common');
const {loadCollection}=require('./project-assets');

function bindPage(index,ref,targetSystem,requirements=[]){
 const pending=(status)=>({status,role:'navigation-only',note:'页面观察只用于定位，不构成业务预期或执行通过。'});
 if(!ref?.page_id)return pending('missing-page-reference');
 if(!targetSystem || targetSystem==='unknown')return pending('unknown-system');
 const candidates=index.pages.filter(p=>p.system===targetSystem&&p.page_id===ref.page_id);
 if(!candidates.length)return pending('page-not-found');
 if(candidates.length!==1)return pending('ambiguous-page');
 const p=candidates[0];
 if(!p.route || !Array.isArray(p.evidence)||!p.evidence.length)return pending('missing-page-evidence');
 const evidence=p.evidence.map(e=>({...e,file:require('./common').artifactPath(e.file,ROOT)}));
 if(evidence.some(e=>!e.sha256||!fs.existsSync(e.file)||sha256File(e.file)!==e.sha256))return pending('stale-page-evidence');
 const routeChecks=requirements.filter(c=>c?.kind==='route');
 if(routeChecks.some(c=>(c.operator||'equals')==='equals' ? p.route!==c.expected : !p.route.includes(c.expected)))return pending('context-route-mismatch');
 return {...pending('located'),page_id:p.page_id,system:p.system,route:p.route,url:p.url,
   menu_path:p.menu_path || [],controls:p.controls || [],evidence};
}
function attachPageBindings(cases,source,indexFile,targetSystem){
 const index=loadCollection(indexFile,'pages');
 if(!Array.isArray(index.pages))throw new Error('PAGE_INDEX_PAGES_REQUIRED');
 return cases.map(c=>({...c,metadata:{...c.metadata,navigation_evidence:{
   ...bindPage(index,c.metadata?.page_ref || source.metadata?.page_ref,c.metadata?.target_system || targetSystem,c.metadata?.context_requirements || source.metadata?.context_requirements || []),
   index_file:indexFile,index_revision:hashDefinition(index),
 }}}));
}
module.exports={bindPage,attachPageBindings};
