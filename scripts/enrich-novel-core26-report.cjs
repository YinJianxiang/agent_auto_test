// Report-only presentation fix. Original run/evidence files remain unchanged.
const fs = require('node:fs');
const path = require('node:path');
const { readDocument } = require('../tools/common');
const root = '.test-workbench/experiments/client-paid-novel/core-26-20261016';
const output = path.join(root, 'allure-results');
const summary = readDocument('docs/requirements/client-paid-novel-20261012/core-26-execution-results-20261016.json');
let updated = 0;
for (const file of fs.readdirSync(output).filter(f => f.endsWith('-result.json'))) {
 const target = path.join(output, file);
 const result = readDocument(target);
 const proof = result.attachments.find(a => a.name === '执行与业务判定依据');
 if (!proof) continue;
 const evidence = readDocument(path.join(output, proof.source));
 const actual = evidence.actual;
 if (actual?.failed_action !== 'db-query') continue;
 const comparison = actual.comparison || {};
 const scenario = summary.scenarios.find(s => String(comparison.key || '').includes(s.batch_id));
 const lines = [
  '失败证据说明：数据库断言失败，此时未进入业务页面。空白浏览器截图没有诊断价值。',
  `用例：${evidence.case_id}`,
  `执行记录：${evidence.run_id}`,
  `失败步骤：第 ${actual.failed_step + 1} 步，数据库查询及断言`,
  `关联键：${comparison.key || '见原始断言信息'}`,
  `检查字段：${comparison.column || '见原始断言信息'}`,
  `预期：${JSON.stringify(comparison.expected)}`,
  `实际：${JSON.stringify(comparison.actual)}`,
  `原始断言：${actual.message}`,
 ];
 if (scenario) lines.push(`关联批次：${scenario.batch_id}；账户：${scenario.account}`,
  `保存的项目快照：${JSON.stringify(scenario.projects)}`,
  '以上为本轮保存记录，并非重新查询的实时状态。');
 if (comparison.column === 'has_media_project') lines.push(
  '含义：预期已有巨量项目，实际没有取得媒体项目ID。',
  '后续配置核验未执行，不能据此判断应用包、监测资产或广告层级配置错误。');
 if (evidence.case_id === 'NOVEL-V4-MEDIA-APP-PACKAGES') lines.push(
  '本轮保存的安卓项目12155快照显示：事件创建中，媒体项目ID为空。',
  '此处属于创建前置条件未满足，报告原始FAIL不代表应用配置已被校验为错误。');
 lines.push('原始失败截图及Run记录保留在原证据目录，本报告不再把空白页作为失败现场展示。');
 const descriptions = {
  'NOVEL-V4-MEDIA-APP-PACKAGES': ['检查广告创建后，巨量项目中的应用主包、分包、应用ID和监测链接是否符合配置。', '第1步：确认巨量项目已创建，尚未开始核对应用配置。', '执行时安卓项目仍在“事件创建中”，没有巨量项目ID，无法继续核验。'],
  'NOVEL-V4-MEDIA-COUNT-HIERARCHY': ['检查巨量中实际创建的项目数量及广告层级是否符合批创配置。', '确认巨量项目已创建时停止，尚未检查数量和层级。', '组合创建未成功：安卓返回授权失效，鸿蒙返回不支持创建，没有可核对的巨量项目。'],
  'NOVEL-V4-MEDIA-BUDGET-MAX': ['检查最大转化广告的日预算是否按配置生效，并验证预算边界。', '检查100元预算的项目是否构建成功时停止，尚未进入巨量核对预算。', '系统要求项目预算至少300元，100元配置构建失败，未生成项目。'],
  'NOVEL-V4-CREATION-IOS-HARMONY': ['检查IOS和鸿蒙配置能否成功创建广告，并在巨量核对结果。', '确认巨量项目已创建时停止，尚未核对项目配置。', 'IOS返回请求频率超限，鸿蒙返回不支持创建，未取得对应巨量项目ID。'],
  'NOVEL-V4-CREATION-MULTI-COMBINATION': ['检查一次提交多个组合后，各组合能否分别创建对应广告。', '提交已生成内部任务；确认巨量项目已创建时停止。', '安卓返回授权失效，鸿蒙返回不支持创建，未生成可验收的巨量项目。'],
 };
 const description = descriptions[evidence.case_id];
 const brief = description ? ['校验什么：'+description[0], '失败在哪一步：'+description[1], '为什么失败：'+description[2], '说明：以上为本轮执行时的结果，后续配置检查未完成。'] : lines;
 const source = result.uuid + '-diagnosis.txt';
 const detailSource = result.uuid + '-diagnosis-details.txt';
 fs.writeFileSync(path.join(output, source), brief.join('\n\n') + '\n');
 fs.writeFileSync(path.join(output, detailSource), lines.join('\n') + '\n');
 if (!result.attachments.some(a => a.source === detailSource)) result.attachments.push({name:'技术详情（原始断言与关联记录）',source:detailSource,type:'text/plain'});
 const failed = result.steps[actual.failed_step];
 if (failed) {
  failed.attachments = failed.attachments.filter(a => !a.type?.startsWith('image/'));
  failed.name = description ? description[1] : failed.name;
  failed.attachments = failed.attachments.filter(a => a.source !== source);
  failed.attachments.push({name:'校验内容、失败步骤和原因', source, type:'text/plain'});
 }
 fs.writeFileSync(target, JSON.stringify(result, null, 2));
 updated++;
}
console.log(JSON.stringify({updated, original_evidence_preserved:true, framework_changed:false}));
