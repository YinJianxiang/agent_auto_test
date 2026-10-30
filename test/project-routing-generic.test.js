'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),{execFileSync}=require('node:child_process');
const {defaultCatalogRef}=require('../tools/project-config');
const {classifyRequirementSystem,systemClassificationIssues,buildNavigationPlan}=require('../tools/system-routing');
const catalog={project_id:'retail-example',systems:{'store-console':{label:'Store console',classifier:{explicit:['Store Console'],routes:['/store-console/']}},'fulfillment-portal':{label:'Fulfillment portal',classifier:{explicit:['Fulfillment Portal'],routes:['/fulfillment/']}}},navigation:{default_entry_system:'store-console'}};
test('a non-advertising project classifies and plans navigation entirely from its catalog',()=>{
 const result=classifyRequirementSystem({content:'Open Fulfillment Portal at /fulfillment/orders'},{catalog});
 assert.equal(result.target_system,'fulfillment-portal');assert.equal(result.system_label,'Fulfillment portal');
 assert.deepEqual(Object.keys(result.scores),['store-console','fulfillment-portal']);
 assert.equal(result.navigation_plan.entry_system,'store-console');
 assert.equal(result.navigation_plan.bootstrap_actions[0].system,'fulfillment-portal');
 assert.equal(classifyRequirementSystem({content:'Store Console and Fulfillment Portal'},{catalog}).target_system,'cross-system');
 assert.equal(classifyRequirementSystem({content:'/newdz/home'},{catalog}).target_system,'unknown');
 assert.equal(buildNavigationPlan('store-console',{catalog}).handoff_required,false);
});
test('case targets are checked against the selected catalog and explicit classification',()=>{
 assert.deepEqual(systemClassificationIssues({require_system_classification:true,target_system:'store-console',system_classification:{target_system:'cross-system'}},{catalog}),[]);
 assert.match(systemClassificationIssues({require_system_classification:true,target_system:'store-console',system_classification:{target_system:'fulfillment-portal'}},{catalog}).join(),/conflicts/);
 assert.match(systemClassificationIssues({require_system_classification:true,target_system:'dasheng'},{catalog}).join(),/unsupported/);
});
test('missing project selection never silently falls back to a business catalog',t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'generic-project-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 const file=path.join(dir,'test-workbench.yaml');
 assert.throws(()=>defaultCatalogRef(file),/SYSTEM_CATALOG_NOT_CONFIGURED/);
 fs.writeFileSync(file,'project_id: retail-example\n');assert.equal(defaultCatalogRef(file),path.join('projects','retail-example','system-catalog.yaml'));
 fs.writeFileSync(file,'project_config: projects/another/catalog.yaml\n');assert.equal(defaultCatalogRef(file),'projects/another/catalog.yaml');
});
test('importing routing and using an explicit catalog needs no active project configuration',()=>{
 const config=require.resolve('../tools/project-config'),routing=require.resolve('../tools/system-routing');
 const script=`const c=require(${JSON.stringify(config)});c.loadSystemCatalog=()=>{throw Error('NO_ACTIVE_PROJECT')};const r=require(${JSON.stringify(routing)});const x=r.classifyRequirementSystem({content:'demo app'},{catalog:{systems:{demo:{classifier:{explicit:['demo app']}}}}});if(x.target_system!=='demo')process.exit(2);`;
 assert.doesNotThrow(()=>execFileSync(process.execPath,['-e',script],{stdio:'pipe'}));
});
