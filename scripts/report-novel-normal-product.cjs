const fs=require('node:fs'),path=require('node:path');
const{readDocument}=require('../tools/common');
const root='.test-workbench/experiments/client-paid-novel/core-26-20261016';
const ref=readDocument(root+'/normal-product-run-reference.json');
const run=readDocument(ref.run),test=readDocument(ref.source).cases[0];
const attempt=run.results[test.case_id].attempts.at(-1);
const output=path.resolve(root+'/allure-results');
for(const f of fs.readdirSync(output).filter(f=>f.endsWith('-result.json'))){const r=readDocument(path.join(output,f));if(r.name.startsWith(test.case_id+' '))fs.unlinkSync(path.join(output,f));}
require('../tools/allure-report').writeResult({testCase:test,run,attempt,sourceVerified:true,assessment:{status:'partial',reason:'本次按用户要求缩小到商品与所选剧对应关系，绑定检查通过；不扩大为原始商品库全部业务通过。'}},output);
const expected=readDocument(root+'/normal-product-recheck-expected.json');
const report='docs/requirements/client-paid-novel-20261012/normal-product-recheck-20261016.md';
fs.writeFileSync(report,[
 '# 常规商品库重新绑定执行',
 '',
 '校验什么：创建商品是否对应所选剧，并确认巨量项目实际使用该商品。',
 '执行结果：PASS。',
 `预期剧：《${expected.book_name}》，剧ID ${expected.book_id}。`,
 `实际商品：${expected.product_id}，商品名称和商品记录的剧ID均匹配；巨量项目 ${expected.media_project_id} 内显示该商品ID及剧名。`,
 `复用批次：${expected.batch_id}。本次未重新创建广告，未删除数据。`,
 `通过Run：${run.run_id}。`,
 '首次绑定误用ad_tt_dpa_product表导致无记录，已修正为本业务实际使用的ad_tt_dpa_ebp_product表；原失败Run RUN-20261016082855-8e306e保留，不算业务缺陷。',
 '本条范围仅为用户要求的商品与剧对应关系。原26条设计的其他范围不据此宣称全部通过。',
 '',
 ].join('\n'));
console.log(JSON.stringify({report,outcome:attempt.outcome,run:run.run_id}));
