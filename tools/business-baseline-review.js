'use strict';

// This prepares review evidence; it never infers semantic coverage from keywords.
const fs = require('node:fs');
const path = require('node:path');
const { artifactPath, sha256File } = require('./common');
const { loadCaseSource } = require('./case-source');

function snapshot(file) {
  return { file: artifactPath(file), sha256: sha256File(file) };
}

function collectRuleEvidence(baseline) {
  return baseline.cases.flatMap((item) => (item.metadata?.evidence_refs || []).map((ref) => {
    const content = fs.readFileSync(artifactPath(ref.file), 'utf8');
    if (!ref.quote || !content.includes(ref.quote)) throw new Error(`RULE_EVIDENCE_MISMATCH: ${item.case_id}: ${ref.file}`);
    return { case_id: item.case_id, ...ref, ...snapshot(ref.file),
      line: content.slice(0, content.indexOf(ref.quote)).split('\n').length };
  }));
}

function prepareReview(baseline, generated, sources) {
  for (const [name, items] of [['baseline', baseline.cases], ['generated', generated.cases]]) {
    if (!Array.isArray(items) || !items.length) throw new Error(`EMPTY_CASES: ${name}`);
    const ids = new Set();
    for (const item of items) {
      if (!item.case_id || !item.title || !item.expected) throw new Error(`CASE_FIELDS_REQUIRED: ${name}`);
      if (ids.has(item.case_id)) throw new Error(`DUPLICATE_CASE_ID: ${name}: ${item.case_id}`);
      ids.add(item.case_id);
    }
  }
  return {
    schema_version: 1, status: 'pending-business-review', sources,
    baseline_provenance: baseline.metadata || {},
    coverage: null,
    note: '没有执行步骤也可审核设计覆盖；本文件不代表执行通过或业务认可。空映射表示待审核，不等于漏测。',
    rules: baseline.cases.map((item) => ({
      baseline: item, generated_case_ids: [], verdict: 'pending', reason: '', reviewer: '',
    })),
    generated_cases: generated.cases.map((item) => ({
      case: item, verdict: 'pending', reason: '', reviewer: '',
    })),
  };
}

function cell(value) {
  return String(typeof value === 'object' ? JSON.stringify(value) : value ?? '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/\|/g, '&#124;').replace(/`/g, '&#96;').replace(/\[/g, '&#91;')
    .replace(/\]/g, '&#93;').replace(/[\r\n]+/g, '<br>');
}

function renderReview(review) {
  const lines = ['# 业务用例对照（待审核）', '', review.note,
    '', '基准来源声明：' + cell(review.baseline_provenance),
    '', '版本：' + cell(review.sources), '',
    '逐条核对基准是否漏测、预期是否错误、是否添加无依据条件。再检查生成侧是否冗余或超出范围。',
    '本工具只准备审核材料，不自动判定语义、不计算未经审核的覆盖率。', '',
    '| 基准编号 | 测什么 | 前置条件 | 应得到什么 | 对应用例 | 结论 |',
    '|---|---|---|---|---|---|'];
  for (const row of review.rules) {
    const c = row.baseline;
    lines.push(`| ${cell(c.case_id)} | ${cell(c.title)} | ${cell(c.preconditions || [])} | ${cell(c.expected)} | 待填写 | 待审核 |`);
  }
  lines.push('', '## 生成用例原文', '', '| 编号 | 测什么 | 前置条件 | 应得到什么 | 步骤 / 动作数 | 结论 |', '|---|---|---|---|---|---|');
  for (const row of review.generated_cases) {
    const c = row.case;
    lines.push(`| ${cell(c.case_id)} | ${cell(c.title)} | ${cell(c.preconditions || [])} | ${cell(c.expected)} | ${(c.steps || []).length} / ${(c.actions || []).length} | 待审核 |`);
  }
  return lines.join('\n') + '\n';
}

if (require.main === module) {
  try {
    const [baselineFile, generatedFile, output] = process.argv.slice(2);
    if (!baselineFile || !generatedFile || !output) throw new Error('Usage: node tools/business-baseline-review.js <baseline> <generated> <new-output-directory>');
    const outDir = artifactPath(path.resolve(output));
    const baseline = loadCaseSource(baselineFile);
    const report = prepareReview(baseline, loadCaseSource(generatedFile), {
      baseline: snapshot(baselineFile), generated: snapshot(generatedFile),
      evidence: collectRuleEvidence(baseline),
    });
    // A fresh directory prevents silently overwriting earlier human decisions.
    fs.mkdirSync(outDir);
    fs.writeFileSync(path.join(outDir, 'review.json'), JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
    fs.writeFileSync(path.join(outDir, 'review.md'), renderReview(report), { flag: 'wx' });
    console.log(path.resolve(outDir, 'review.md'));
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}

module.exports = { prepareReview, renderReview, collectRuleEvidence };
