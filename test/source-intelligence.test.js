'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { scan } = require('../tools/source-intelligence');

test('source scan loads repositories and vocabulary from an unrelated project catalog',t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'retail-source-'));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  fs.mkdirSync(path.join(root,'storefront'));
  fs.writeFileSync(path.join(root,'storefront','app.js'),"fetch('/fulfillment/orders'); // parcel\nconst other = '/newdz/home';\n");
  const catalog=path.join(root,'catalog.json');fs.writeFileSync(catalog,JSON.stringify({systems:{store:{}},intelligence:{source_scan:{projects:[{id:'storefront',kind:'frontend',path:'storefront'}],business_terms:['parcel']}}}));
  const result=scan({sourceRoot:root,projectConfig:catalog});
  assert.deepEqual(result.projects.map(x=>x.id),['storefront']);
  assert.equal(result.projects[0].assets.api_calls[0].value,'/fulfillment/orders');
  assert.deepEqual(result.projects[0].assets.business_terms.map(x=>x.term),['parcel']);
  assert.throws(()=>scan({sourceRoot:root,projects:[]}),/SOURCE_PROJECTS_REQUIRED/);
});

test('source intelligence extracts frontend routes and backend mappings without secrets', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'harness-source-'));
  fs.mkdirSync(path.join(root, 'intelligent'), { recursive: true });
  fs.mkdirSync(path.join(root, 'market-api'), { recursive: true });
  fs.writeFileSync(path.join(root, 'intelligent', 'router.ts'), "const routes = [{ path: '/demo', component: Demo }];\nconst token = 'should-not-be-recorded';\n");
  fs.writeFileSync(path.join(root, 'market-api', 'DemoController.java'), '@RestController\n@RequestMapping("/demo")\npublic class DemoController {\n@GetMapping("/list")\npublic Object list() { return null; }\n}\n');
  fs.writeFileSync(path.join(root, 'market-api', 'DemoMapper.xml'), '<select id="selectDemo">select * from demo_table</select>');
  const result = scan({
    sourceRoot: root,
    projects: [
      { id: 'intelligent', kind: 'frontend', path: 'intelligent' },
      { id: 'market-api', kind: 'backend', path: 'market-api' },
    ],
  });
  const frontend = result.projects.find((item) => item.id === 'intelligent');
  const backend = result.projects.find((item) => item.id === 'market-api');
  assert.ok(frontend.assets.routes.some((item) => item.value === '/demo'));
  assert.ok(backend.assets.controller_mappings.some((item) => item.value === '/demo'));
  assert.ok(backend.assets.sql_statements.some((item) => item.id === 'selectDemo'));
  assert.ok(backend.assets.table_references.some((item) => item.snippet.includes('demo_table')));
  assert.doesNotMatch(JSON.stringify(result), /should-not-be-recorded/);
});
