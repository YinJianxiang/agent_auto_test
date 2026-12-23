'use strict';

const path = require('node:path');
const { ensureDir, writeDocument } = require('./common');
const { fetchStoryFromUrl } = require('./integrations/tapd');
const { classifyRequirementSystem } = require('./system-routing');
const { buildCoverageMatrix } = require('../core/coverage-planner');

function splitRequirementLines(content) {
  return String(content || '').split(/\r?\n/).map((line) => line.replace(/^\s*(?:[-*]|\d+[.)])\s*/, '').trim()).filter(Boolean);
}

function analyzeRequirement(source) {
  const lines = splitRequirementLines(source.content);
  const acceptance = lines.filter((line) => /验收|预期|应该|支持|允许|不得|必须|成功|失败|展示|跳转/.test(line));
  const scope = acceptance.length ? acceptance : lines.filter((line) => !line.startsWith('#'));
  const inventory = String(source.content || '').split(/\r?\n/).flatMap((text, index) => text.trim() ? [{
    line: index + 1, text, status: 'needs-review',
  }] : []);
  const links = [...String(source.content || '').matchAll(/(!?)\[[^\]]*\]\(([^\s)]+)[^)]*\)/g)]
    .map(match => ({ url: match[2], kind: match[1] ? 'image' : 'linked-document', status: 'not-reviewed' }));
  return {
    result: {
      message_type: 'confirmation',
      summary: `已读取需求“${source.title}”，整理了${scope.length}个候选分析方向；尚未完成业务规则理解与确认。`,
      findings: [`来源：TAPD workspace=${source.workspace_id}, story=${source.story_id}`],
      risks: ['当前仅完成需求分析，尚未从需求文本推导可靠的页面 selector、账号和测试数据。'],
      test_scope: scope,
      uncertainties: ['需要确认目标环境 URL、登录态/账号、可执行页面路径以及是否允许真实写入。'],
    },
    source: 'local',
    understanding: { status: 'NEEDS_ANALYST', confirmed_rules: [], candidates: scope,
      next_step: '先通过requirements rules-init建立来源快照，由当前Agent填写范围、条件、预期及出处，再rules-check；关键词候选不作为正式验收规则。',
      dimensions: require('./requirement-understanding').dimensions,
      automatic_semantic_confirmation: false },
    requirement_inventory: { complete: false, truncated: false, lines: inventory, links,
      note: '关键词仅用于列出候选验收点；其余正文、外链和图片仍须审核，不据此声明规则完整。' },
  };
}

function makeDraftCase(source, analysis, systemClassification = classifyRequirementSystem(source)) {
  const result = analysis?.result || analysis || {};
  const scope = Array.isArray(result.test_scope) ? result.test_scope : [];
  const steps = scope.length ? scope.map((item) => String(item)) : ['打开需求对应页面', '按需求执行主流程'];
  return {
    case_id: `TAPD-${source.workspace_id}-${source.story_id}`,
    title: source.title,
    steps,
    expected: '待逐条审核需求规则、精确预期与独立断言后进行业务验收',
    actions: [],
    boundaries: Array.isArray(result.risks) ? result.risks : [],
    metadata: {
      status: 'draft',
      verification: { level: 'observation', limitations: ['当前是需求分析草稿，尚无已确认的业务验收规则'] },
      source: source.url,
      require_system_classification: true,
      target_system: systemClassification.target_system,
      system_classification: systemClassification,
      navigation_plan: systemClassification.navigation_plan,
      reason: '先完成新旧系统归类，再补齐 selector、账号和数据；未确认归属的需求不会进入可执行 UI 流程。',
      coverage_plan: buildCoverageMatrix({ scope }),
    },
  };
}

async function analyzeTapdUrl(url, options = {}) {
  const source = await fetchStoryFromUrl(url);
  const analysis = analyzeRequirement(source);
  const imageCount = [...source.content.matchAll(/!\[[^\]]*\]\(/g)].length;
  if (imageCount) {
    source.image_evidence = options.imageDir
      ? await require('./requirement-images').fetchTapdImages(source.content, source.workspace_id, options.imageDir)
      : { status: 'not-fetched', image_count: imageCount };
    if (!options.imageDir || source.image_evidence.images.some(image => image.status !== 'fetched')) {
      analysis.result.risks.push('需求包含尚未取得的原型图，正文可读不代表图文证据完整。');
    }
  }
  const systemClassification = classifyRequirementSystem(source, { visualEvidence: options.visualEvidence, catalogRef: options.projectConfig });
  const enrichedAnalysis = { ...analysis, result: { ...(analysis.result || {}), system_classification: systemClassification } };
  return { source, analysis: enrichedAnalysis, system_classification: systemClassification, draft_case: makeDraftCase(source, enrichedAnalysis, systemClassification) };
}

function saveAnalysisArtifact(result, output) {
  const file = require('./output-store').resolve(path.resolve(output));
  ensureDir(path.dirname(file));
  writeDocument(file, result);
  return file;
}

module.exports = { splitRequirementLines, analyzeRequirement, makeDraftCase, analyzeTapdUrl, saveAnalysisArtifact };
