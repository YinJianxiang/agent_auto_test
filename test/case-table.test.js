'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {renderTable,writeCaseTable,buildRows}=require('../tools/case-table');
test('display preserves missing steps and rule evidence without inventing approval or execution',()=>{
 const source={cases:[{case_id:'R1',title:'ratio',expected:'30%',metadata:{evidence_refs:[{file:'rule.md',quote:'6/20'}]}}]};
 const row=buildRows(source)[0];assert.equal(row.action_count,0);assert.deepEqual(row.steps,[]);assert.match(row.source[0],/6\/20/);
 const report=renderTable(source,'cases.json','sha256:x');assert.match(report,/未自动补造/);assert.match(report,/30%/);assert.match(report,/不是执行报告/);
});
test('table loads YAML, keeps module and priority, escapes content, and preserves source bytes',()=>{
 const dir=fs.mkdtempSync(path.join(require('../tools/common').ROOT,'.test-workbench','case-table-'));
 try{
  const input=path.join(dir,'cases.yaml'),out=path.join(dir,'table.md');
  const data='cases:\n  - case_id: C1\n    title: "<script>|[bad]"\n    module: billing\n    priority: P1\n    expected: done\n';
  fs.writeFileSync(input,data);writeCaseTable(input,out);
  const rendered=fs.readFileSync(out,'utf8');assert.match(rendered,/billing \/ P1/);assert.doesNotMatch(rendered,/<script>/);assert.match(rendered,/&#124;/);
  assert.equal(fs.readFileSync(input,'utf8'),data);assert.throws(()=>writeCaseTable(input,input),/DIFFER/);
 }finally{fs.rmSync(dir,{recursive:true,force:true});}
});
