'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {chromium} = require('playwright');
const {performAction,actionValidationIssues} = require('../tools/playwright-runner');

test('remote options require a matching successful response and detect forbidden IDs',async()=>{
 const browser=await chromium.launch({headless:true});
 try {
  const page=await browser.newPage();
  await page.route('https://fixture.test/**',async route=>{
   if(route.request().url().endsWith('/lookup')) {
    const key=route.request().postDataJSON().keyword;
    await route.fulfill({json:{code:key==='error'?500:200,data:key==='none'?[]:[{id:'123'}]}});
   } else await route.fulfill({contentType:'text/html',body:`<input oninput="fetch('/lookup',{method:'POST',body:JSON.stringify({keyword:this.value})})">`});
  });
  await page.goto('https://fixture.test/');
  const base={action:'expect-remote-options',selector:'input',response_path_suffix:'/lookup',search_field:'keyword',id_field:'id'};
  assert.ok(actionValidationIssues([base]).length);
  const result=await performAction(page,{...base,search:'none',absent:['123']},{values:{}});
  assert.deepEqual(result.option_ids,[]);
  await assert.rejects(performAction(page,{...base,search:'12',absent:['123']},{values:{}}),/unexpected remote option/);
  await assert.rejects(performAction(page,{...base,search:'error',absent:['123']},{values:{}}),/successful list/);
 }finally{await browser.close();}
});

test('explicit Element adapter reconstructs rowspan and catches swapped person metrics',async()=>{
 const browser=await chromium.launch({headless:true});
 try {
  const page=await browser.newPage();
  await page.setContent('<table><thead><tr><th class="el-table_1_column_1">book</th><th class="el-table_1_column_2">person</th><th class="el-table_1_column_3">amount</th></tr></thead><tbody><tr><td rowspan="2" class="el-table_1_column_1">x</td><td class="el-table_1_column_2">a</td><td class="el-table_1_column_3">10</td></tr><tr><td class="el-table_1_column_2">b</td><td class="el-table_1_column_3">90</td></tr></tbody></table>');
  const action={action:'expect-table-records',adapter:'element-ui',selector:'table',keyColumns:['book','person'],records:[{book:'x',person:'a',amount:10},{book:'x',person:'b',amount:90}]};
  assert.equal((await performAction(page,action,{values:{}})).row_count,2);
  const wrong={...action,records:[{book:'x',person:'a',amount:90},{book:'x',person:'b',amount:10}]};
  await assert.rejects(performAction(page,wrong,{values:{}}),/column amount/);
 }finally{await browser.close();}
});
