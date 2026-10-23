'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {bindPage,attachPageBindings}=require('../tools/page-binding');
const {sha256File}=require('../tools/common');
test('page selection never borrows another system or picks an ambiguous page',()=>{
 const pages=[{page_id:'report',system:'other',route:'/other'}];
 assert.equal(bindPage({pages},{page_id:'report'},'dasheng').status,'page-not-found');
 assert.equal(bindPage({pages},null,'dasheng').status,'missing-page-reference');
 assert.equal(bindPage({pages:[{page_id:'report',system:'dasheng'},{page_id:'report',system:'dasheng'}]},{page_id:'report'},'dasheng').status,'ambiguous-page');
});
test('page bindings preserve expectations and reject stale navigation evidence',()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'page-binding-'));
 try{
 const file=path.join(dir,'observed.json');fs.writeFileSync(file,'{}');
 const index=path.join(dir,'index.json');fs.writeFileSync(index,JSON.stringify({pages:[{page_id:'report',system:'dasheng',route:'/report',expected:'wrong invented expectation',evidence:[{file,sha256:sha256File(file)}]}]}));
 const c={case_id:'A',expected:'6/20=30%',steps:[],actions:[]};const source={metadata:{page_ref:{page_id:'report'}}};
 const bound=attachPageBindings([c],source,index,'dasheng')[0];assert.equal(bound.expected,c.expected);assert.deepEqual(bound.actions,[]);assert.deepEqual(bound.steps,[]);assert.equal(bound.metadata.navigation_evidence.status,'located');assert.equal(bound.metadata.navigation_evidence.expected,undefined);
 fs.writeFileSync(file,'changed');assert.equal(attachPageBindings([c],source,index,'dasheng')[0].metadata.navigation_evidence.status,'stale-page-evidence');
 }finally{fs.rmSync(dir,{recursive:true,force:true});}
});
