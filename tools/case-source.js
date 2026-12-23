'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { systemClassificationIssues } = require('./system-routing');
const { contextIssues } = require('./context-preflight');
const {
  ROOT,
  readDocument,
  sha256Bytes,
  resolveProjectPath,
} = require('./common');

const CASE_FIELDS = ['case_id', 'title', 'steps', 'expected'];

function normalizeCase(raw, sourceFile) {
  const value = raw || {};
  const caseId = value.case_id || value.caseId || value.id;
  const title = value.title || value.name || caseId;
  const steps = Array.isArray(value.steps) ? value.steps : [];
  const expected = value.expected || value.expected_result || value.expectedResult || '';
  const actions = Array.isArray(value.actions) ? value.actions : [];
  return {
    case_id: caseId,
    title,
    module: value.module,
    priority: value.priority,
    steps,
    preconditions: value.preconditions || [],
    expected,
    actions,
    ...(value.test_design ? {test_design:value.test_design} : {}),
    boundaries: value.boundaries || value.edge_cases || [],
    metadata: value.metadata || {},
    source_file: sourceFile,
  };
}

function parseMarkdown(text, sourceFile) {
  const lines = text.split(/\r?\n/);
  const cases = [];
  let current = null;
  let section = null;

  function flush() {
    if (!current) return;
    current.steps = current.steps.map((step) => step.trim()).filter(Boolean);
    current.expected = current.expected.trim();
    delete current._actionLines;
    cases.push(normalizeCase(current, sourceFile));
    current = null;
    section = null;
  }

  for (const line of lines) {
    if (/^```(?:playwright|actions)\s*$/i.test(line.trim())) {
      if (current) { section = '__actions__'; current._actionLines = []; }
      continue;
    }
    if (line.trim() === '```' && current && section === '__actions__') {
      const raw = current._actionLines.join('\n').trim();
      try { current.actions = require('yaml').parse(raw); } catch (error) { throw new Error(`INVALID_PLAYWRIGHT_ACTION_BLOCK: ${sourceFile}: ${error.message}`); }
      section = null;
      continue;
    }
    if (current && section === '__actions__') { current._actionLines.push(line); continue; }
    const caseHeader = line.match(/^##\s+([^\s].*?)\s*$/);
    if (caseHeader) {
      flush();
      current = { case_id: caseHeader[1].trim(), title: caseHeader[1].trim(), steps: [], expected: '', actions: [] };
      continue;
    }
    if (!current) continue;
    const heading = line.match(/^###\s+(.+)$/);
    if (heading) {
      section = heading[1].trim().toLowerCase();
      continue;
    }
    if (/^\s*[-*]\s+/.test(line) || /^\s*\d+[.)]\s+/.test(line)) {
      const item = line.replace(/^\s*(?:[-*]|\d+[.)])\s+/, '').trim();
      if (section && /step|步骤/.test(section)) current.steps.push(item);
      else if (section && /boundar|边界/.test(section)) current.boundaries = (current.boundaries || []).concat(item);
      else if (section && /expected|预期/.test(section)) current.expected += `${item}\n`;
      continue;
    }
    if (section && /expected|预期/.test(section) && line.trim()) current.expected += `${line.trim()}\n`;
  }
  flush();
  return cases;
}

function parseJsonSource(value, sourceFile) {
  const rawCases = Array.isArray(value) ? value : (value.cases || value.testcases || [value]);
  return rawCases.map((item) => normalizeCase(value.metadata?.requirement_contract ? { ...item,
    metadata: { ...item.metadata, requirement_contract: value.metadata.requirement_contract,
      verification: item.metadata?.verification || { level: 'business', bindings: [] } } } : item, sourceFile));
}

function loadCaseSource(ref, projectRoot = ROOT) {
  const file = resolveProjectPath(ref, projectRoot);
  if (!fs.existsSync(file)) throw new Error(`CASE_SOURCE_NOT_FOUND: ${ref}`);
  const bytes = fs.readFileSync(file);
  const text = bytes.toString('utf8').replace(/^\uFEFF/, '');
  const ext = path.extname(file).toLowerCase();
  let cases, metadata = {};
  if (ext === '.md' || ext === '.markdown' || ext === '.txt') cases = parseMarkdown(text, ref);
  else if (['.json','.yaml','.yml'].includes(ext)) {
    const document = ext === '.json' ? JSON.parse(text) : require('yaml').parse(text);
    cases = parseJsonSource(document, ref);
    metadata = document?.metadata || {};
  }
  else throw new Error(`UNSUPPORTED_CASE_SOURCE: ${ext}`);
  return {
    file,
    ref,
    revision: `sha256:${sha256Bytes(bytes)}`,
    cases,
    metadata,
  };
}

function selectCases(source, selection) {
  const mode = selection?.mode || 'all';
  if (mode === 'all') return source.cases;
  if (mode === 'ids') {
    const ids = new Set(selection.case_ids || []);
    return source.cases.filter((item) => ids.has(item.case_id));
  }
  throw new Error(`INVALID_SELECTION_MODE: ${mode}`);
}

function executableIssues(testCase) {
  const issues = [];
  if (!testCase.case_id) issues.push('missing case_id');
  if (!testCase.title) issues.push('missing title');
  if (!Array.isArray(testCase.steps) || testCase.steps.length === 0) issues.push('missing steps');
  if (!testCase.expected) issues.push('missing expected');
  if (testCase.actions.length === 0) issues.push('missing Playwright actions');
  const flow = testCase.metadata?.flow_binding;
  if (flow?.status === 'expanded' && !testCase.metadata?.requirement_contract) {
    const bindings = testCase.metadata.assertion_bindings || [];
    const requirement = testCase.metadata.requirement_id || testCase.case_id;
    if (!bindings.length || !bindings.every(b => b.requirement_id === requirement
        && Number.isInteger(b.action_index) && b.action_index >= flow.action_count
        && /^(expect-|assert-)/.test(testCase.actions[b.action_index]?.action || ''))) {
      issues.push('reused operations require independent business assertion bindings');
    }
  }
  if (testCase.metadata?.generated_type === 'business-rule-draft' && !testCase.metadata?.requirement_contract) {
    if (testCase.metadata.review_status !== 'approved') issues.push('business rule requires review and binding');
    const bindings = testCase.metadata.assertion_bindings || [];
    if (!bindings.length || !bindings.every((binding) => binding.requirement_id === testCase.metadata.requirement_id
      && Number.isInteger(binding.action_index) && binding.action_index >= 0
      && /^(expect-|assert-)/.test(testCase.actions[binding.action_index]?.action || ''))) {
      issues.push('business rule requires explicit assertion bindings');
    }
  }
  issues.push(...systemClassificationIssues(testCase.metadata));
  issues.push(...contextIssues(testCase));
  issues.push(...require('./test-design').bindingIssues(testCase));
  issues.push(...require('./business-verification').verificationIssues(testCase));
  return issues;
}

module.exports = {
  CASE_FIELDS,
  loadCaseSource,
  selectCases,
  executableIssues,
  parseMarkdown,
  parseJsonSource,
};
