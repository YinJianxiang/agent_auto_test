'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {contextIssues,verifyContext}=require('../tools/context-preflight');
const {bindPage}=require('../tools/page-binding');
const {sha256File}=require('../tools/common');

test('business draft requires explicit context and safe navigation before execution',()=>{
 const c={actions:[{action:'goto',url:'/page'},{action:'click',selector:'#submit'}],metadata:{generated_type:'business-rule-draft'}};
 assert.ok(contextIssues(c).includes('context requirements are required'));
 c.metadata.context_requirements=[{id:'page',kind:'route',expected:'/page'}];
 c.metadata.preflight_action_count=1;
 assert.deepEqual(contextIssues(c),[]);
 c.metadata.preflight_action_count=2;
 assert.ok(contextIssues(c).some(x=>x.includes('preflight action[1]')));
});

test('same display name cannot satisfy wrong route or missing page feature',async()=>{
 const requirements=[{id:'variant',kind:'route',expected:'/app#/special/list'},
  {id:'feature',kind:'text',expected:'Special option'}];
 const page={url:()=> 'https://example.test/app#/ordinary/list',locator:()=>({innerText:async()=> 'Ordinary list'})};
 assert.deepEqual(await verifyContext(page,requirements),['variant: route mismatch','feature: text missing']);
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'context-page-'));
 try{
  const file=path.join(dir,'observation.json');fs.writeFileSync(file,'{}');
  const index={pages:[{page_id:'list',system:'demo',route:'/app#/ordinary/list',evidence:[{file,sha256:sha256File(file)}]}]};
  assert.equal(bindPage(index,{page_id:'list'},'demo',requirements).status,'context-route-mismatch');
 }finally{fs.rmSync(dir,{recursive:true,force:true});}
});

test('fixture prerequisites are evaluated from actual prepared values',async()=>{
 const page={url:()=> 'https://example.test/app#/special/list',locator:()=>({innerText:async()=> 'Special option'})};
 const checks=[{id:'variant',kind:'route',expected:'/app#/special/list'},
  {id:'entity',kind:'fixture',path:'fixtures.entity.rows.0.id'}];
 assert.deepEqual(await verifyContext(page,checks,{}),['entity: fixture missing or mismatched']);
 assert.deepEqual(await verifyContext(page,checks,{fixtures:{entity:{rows:[{id:42}]}}}),[]);
 const apiCase={actions:[{action:'api-request',url:'/items'}],metadata:{require_context_preflight:true,context_requirements:[checks[1]],preflight_action_count:0}};
 assert.deepEqual(contextIssues(apiCase),[]);
});
