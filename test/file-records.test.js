'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),XLSX=require('xlsx');
const {performFileAction}=require('../tools/playwright-runner');const {actionValidationIssues,actionCapabilities}=require('../tools/action-contract');
test('downloaded records use independent IDs and values, rejecting a wrong row despite equal row count',async()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'file-records-')),file=path.join(dir,'export.xlsx');
 try{const w=XLSX.utils.book_new();XLSX.utils.book_append_sheet(w,XLSX.utils.json_to_sheet([{'剧目ID':'B','过审素材数':0},{'剧目ID':'A','过审素材数':2}]),'Data');XLSX.writeFile(w,file);
 const action={action:'expect-file-records',fileFrom:'download',keyColumns:['剧目ID'],records:[{'剧目ID':'A','过审素材数':2},{'剧目ID':'B','过审素材数':0}]};
 assert.deepEqual(actionValidationIssues([action]),[]);assert.ok(actionCapabilities([action]).includes('file-read'));
 const context={values:{download:{path:file}}};assert.equal((await performFileAction(action,context)).row_count,2);
 await assert.rejects(()=>performFileAction({...action,records:[{'剧目ID':'C','过审素材数':2},{'剧目ID':'B','过审素材数':0}]},context),/ASSERTION_FAILED/);
 await assert.rejects(()=>performFileAction({...action,records:[{'剧目ID':'A','过审素材数':3},{'剧目ID':'B','过审素材数':0}]},context),/ASSERTION_FAILED/);
 }finally{fs.rmSync(dir,{recursive:true,force:true});}
});
