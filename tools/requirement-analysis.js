'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { ROOT, ensureDir, writeDocument, readDocument } = require('./common');
const { fetchStoryFromUrl } = require('./integrations/tapd');
const { classifyRequirementSystem } = require('./system-routing');
const { buildCoverageMatrix } = require('../core/coverage-planner');

function splitRequirementLines(content) {
  return String(content || '').split(/\r?\n/).map((line) => line.replace(/^\s*(?:[-*]|\d+[.)])\s*/, '').trim()).filter(Boolean);
}

function heuristicAnalysis(source) {
  const lines = splitRequirementLines(source.content);
  const acceptance = lines.filter((line) => /验收|预期|应该|支持|允许|不得|必须|成功|失败|展示|跳转/.test(line)).slice(0, 12);
  const scope = acceptance.length ? acceptance : lines.filter((line) => !line.startsWith('#')).slice(0, 8);
  return {
    result: {
      message_type: 'confirmation',
      summary: `已读取 TAPD 需求“${source.title}”，建议先覆盖 ${Math.max(scope.length, 1)} 个验收点。`,
      findings: [`来源：TAPD workspace=${source.workspace_id}, story=${source.story_id}`],
      risks: ['当前仅完成需求分析，尚未从需求文本推导可靠的页面 selector、账号和测试数据。'],
      test_scope: scope,
      uncertainties: ['需要确认目标环境 URL、登录态/账号、可执行页面路径以及是否允许真实写入。'],
    },
    source: 'heuristic',
  };
}

function buildChangeAnalyzePayload(source) {
  return {
    mail_context: { message_id: `tapd-${source.workspace_id}-${source.story_id}`, subject: source.title, sender: 'tapd', body_text: source.content },
    requirements: [{ title: source.title, content: source.content, acceptance_criteria: splitRequirementLines(source.content).slice(0, 30), source_url: source.url }],
    requirement_urls: [source.url],
    repositories: [{ project: 'requirement-only', base_branch: '', target_branch: '', commits: [], changed_files: [], diff: '' }],
    analysis_mode: 'requirement-to-playwright-test-scope',
    evidence_warnings: ['This request is requirement-only; no repository diff was supplied.'],
  };
}

async function analyzeWithChangeAnalyze(source, url) {
  const endpoint = url || process.env.CHANGE_ANALYZE_URL || process.env.LLM_SERVER_URL;
  if (!endpoint) return heuristicAnalysis(source);
  const response = await fetch(endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(buildChangeAnalyzePayload(source)) });
  const text = await response.text();
  let value;
  try { value = JSON.parse(text); } catch (error) { throw new Error(`CHANGE_ANALYZE_INVALID_JSON: ${text.slice(0, 300)}`); }
  if (!response.ok) throw new Error(`CHANGE_ANALYZE_HTTP_${response.status}: ${value.error || text.slice(0, 300)}`);
  return { ...value, source: 'change_analyze', endpoint };
}

function makeDraftCase(source, analysis, systemClassification = classifyRequirementSystem(source)) {
  const result = analysis?.result || analysis || {};
  const scope = Array.isArray(result.test_scope) ? result.test_scope : [];
  const steps = scope.length ? scope.map((item) => String(item)) : ['打开需求对应页面', '按需求执行主流程'];
  return {
    case_id: `TAPD-${source.workspace_id}-${source.story_id}`,
    title: source.title,
    steps,
    expected: result.summary || '满足 TAPD 需求中的验收标准',
    actions: [],
    boundaries: Array.isArray(result.risks) ? result.risks : [],
    metadata: {
      status: 'draft',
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
  const analysis = await analyzeWithChangeAnalyze(source, options.analysisUrl);
  const systemClassification = classifyRequirementSystem(source, { visualEvidence: options.visualEvidence, catalogRef: options.projectConfig });
  const enrichedAnalysis = { ...analysis, result: { ...(analysis.result || {}), system_classification: systemClassification } };
  return { source, analysis: enrichedAnalysis, system_classification: systemClassification, draft_case: makeDraftCase(source, enrichedAnalysis, systemClassification) };
}

function saveAnalysisArtifact(result, output) {
  const file = path.resolve(output);
  ensureDir(path.dirname(file));
  writeDocument(file, result);
  return file;
}

module.exports = { splitRequirementLines, heuristicAnalysis, buildChangeAnalyzePayload, analyzeWithChangeAnalyze, makeDraftCase, analyzeTapdUrl, saveAnalysisArtifact };
