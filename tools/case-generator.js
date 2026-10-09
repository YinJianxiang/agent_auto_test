'use strict';

const path = require('node:path');
const { readDocument, writeDocument, hashDefinition } = require('./common');
const { classifyRequirementSystem } = require('./system-routing');
const { loadSystemCatalog } = require('./project-config');
const { loadBusinessKnowledge } = require('./business-knowledge');
const { buildKnowledgeDrivenCases } = require('./knowledge-case-planner');
const { buildCoverageMatrix, buildAtomicTestPlan } = require('../core/coverage-planner');
const { assessCaseQuality } = require('./case-quality');
const { loadDeepKnowledge } = require('./deep-knowledge');
const { buildBusinessCasePlan } = require('./business-case-planner');

function args(argv) {
  const out = { _: [] };
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    if (!token.startsWith('--')) { out._.push(token); continue; }
    const key = token.slice(2);
    const next = argv[index + 1];
    if (next && !next.startsWith('--')) { out[key] = next; index += 1; } else out[key] = true;
  }
  return out;
}

function requirementText(source) {
  return [source.metadata?.requirement_title, source.metadata?.requirement_scope, source.title, ...(source.scope || []), ...(source.acceptanceCriteria || []).map((item) => typeof item === 'string' ? item : [item.title, item.expected].filter(Boolean).join(' ')), ...(source.operations || []), ...(source.filters || []), ...((source.cases || []).map((item) => [item.title, ...(item.steps || []), item.expected].join(' ')))].flat().filter(Boolean).join('\n');
}

function buildScope(source) {
  return [
    ...(Array.isArray(source.scope) ? source.scope : []),
    ...(Array.isArray(source.acceptanceCriteria) ? source.acceptanceCriteria.map((item) => typeof item === 'string' ? item : item.expected).filter(Boolean) : []),
    ...(Array.isArray(source.operations) ? source.operations : []),
    ...(Array.isArray(source.filters) ? source.filters : []),
    ...(source.metadata?.requirement_scope ? [source.metadata.requirement_scope] : []),
    ...((source.cases || []).flatMap((item) => [item.title, ...(item.steps || []), item.expected].filter(Boolean))),
  ];
}

function atomicCase(point, classification, targetSystem) {
  return {
    case_id: `atomic-${point.test_point_id}`,
    title: point.title,
    steps: [point.title],
    expected: `Oracle: ${point.oracle_type}`,
    actions: [],
    boundaries: [],
    metadata: {
      generated_type: 'atomic-test-point',
      dimension: point.dimension,
      scenario: point.scenario,
      oracle_type: point.oracle_type,
      plan_status: point.status,
      execution_status: point.execution_status,
      required_assets: point.required_assets,
      evidence: point.evidence,
      require_system_classification: true,
      target_system: targetSystem,
      system_classification: classification,
    },
  };
}

function loadKnowledgeForCase(options = {}) {
  const catalog = loadSystemCatalog(options.projectConfig);
  const ref = options.knowledge || catalog.intelligence?.business_knowledge;
  if (!ref) return null;
  return loadBusinessKnowledge(ref);
}

function knowledgeContext(knowledge) {
  if (!knowledge) return null;
  return {
    file: knowledge.__file,
    hash: knowledge.knowledge_hash,
    generated_at: knowledge.generated_at,
    snapshot_stale: knowledge.__stale === true,
    provenance: knowledge.__provenance,
    method: knowledge.method,
    systems: knowledge.facts?.systems?.map((item) => item.id) || [],
    pages: knowledge.facts?.pages?.map((item) => ({ id: item.id, system: item.system, route: item.route })) || [],
    browser_observations: knowledge.facts?.browser_observations?.map((item) => ({ system: item.system, route: item.route, url: item.url })) || [],
    candidate_counts: {
      ui: knowledge.facts?.ui_candidates?.length || 0,
      api: knowledge.facts?.api_candidates?.length || 0,
      database: knowledge.facts?.database_candidates?.length || 0,
      business_terms: knowledge.facts?.business_terms?.length || 0,
    },
  };
}

function generateCaseSource(inputFile, outputFile, options = {}) {
  const source = readDocument(inputFile);
  const sourceCases = Array.isArray(source.cases) ? source.cases : [];
  const text = requirementText(source);
  if (!text && sourceCases.length === 0) throw new Error('CASE_SOURCE_HAS_NO_REQUIREMENT_CONTENT');
  const knowledge = loadKnowledgeForCase(options);
  const catalog = loadSystemCatalog(options.projectConfig);
  const deepKnowledge = loadDeepKnowledge(options.deepKnowledgeRegistry || catalog.intelligence?.deep_knowledge_registry,
    { text, changedFiles: source.changed_files || source.metadata?.changed_files || [] });
  const classification = classifyRequirementSystem({
    title: source.metadata?.requirement_title || source.title || path.basename(inputFile),
    content: text,
    visual_evidence: knowledge?.facts?.browser_observations?.flatMap((item) => [item.title, item.route, item.url].filter(Boolean)) || [],
  }, { catalogRef: options.projectConfig });
  const scope = buildScope(source);
  const targetSystem = source.metadata?.target_system || classification.target_system;
  const modes = ['business-knowledge-plan', 'atomic-plan', 'knowledge-plan', 'generic-harness-coverage-aware'];
  const mode = options.mode || (modes.includes(source.metadata?.generation_mode) ? source.metadata.generation_mode : null)
    || catalog.intelligence?.generation_mode || 'generic-harness-coverage-aware';
  if (!modes.includes(mode)) throw new Error(`INVALID_GENERATION_MODE: ${mode}`);
  const businessPlan = mode === 'business-knowledge-plan' ? buildBusinessCasePlan(source, deepKnowledge, classification, targetSystem) : null;
  const coverage = buildCoverageMatrix({
    scope,
    acceptanceCriteria: (source.acceptanceCriteria || []).map((item) => typeof item === 'string' ? item : item.expected),
    operations: source.operations,
    filters: source.filters,
    assets: source.metadata?.assets || source.assets,
    require_database_oracle: source.metadata?.require_database_oracle,
    allow_mutation: source.metadata?.allow_mutation,
  });
  const atomicPlan = buildAtomicTestPlan({
    scope,
    acceptanceCriteria: (source.acceptanceCriteria || []).map((item) => typeof item === 'string' ? item : item.expected),
    operations: source.operations,
    filters: source.filters,
    expected: sourceCases.map((item) => item.expected).filter(Boolean),
    assets: source.metadata?.assets || source.assets,
    require_database_oracle: source.metadata?.require_database_oracle,
    allow_mutation: source.metadata?.allow_mutation,
  });
  const knowledgePlan = mode === 'knowledge-plan'
    ? buildKnowledgeDrivenCases(source, knowledge, classification, targetSystem)
    : null;
  const cases = businessPlan ? businessPlan.cases : mode === 'atomic-plan'
    ? atomicPlan.points.map((point) => atomicCase(point, classification, targetSystem))
    : mode === 'knowledge-plan'
      ? knowledgePlan.cases.map((item) => ({
        ...item,
        metadata: {
          ...(item.metadata || {}),
          require_system_classification: true,
          target_system: item.metadata?.target_system || targetSystem,
          system_classification: item.metadata?.system_classification || classification,
        },
      }))
      : sourceCases.map((item) => ({
        ...item,
        metadata: {
          ...(item.metadata || {}),
          require_system_classification: true,
          target_system: item.metadata?.target_system || targetSystem,
          system_classification: item.metadata?.system_classification || classification,
          coverage_dimensions: buildCoverageMatrix({ scope: [item.title, ...(item.steps || []), item.expected].filter(Boolean) }).dimensions.filter((dimension) => dimension.status === 'planned').map((dimension) => dimension.id),
        },
      }));
  const output = {
    ...source,
    schema_version: source.schema_version || 1,
    metadata: {
      ...(source.metadata || {}),
      generated_at: new Date().toISOString(),
      generation_mode: mode,
      target_system: targetSystem,
      system_classification: classification,
      coverage_plan: coverage,
      atomic_plan: atomicPlan,
      knowledge_plan: knowledgePlan?.summary || null,
      source_revision: hashDefinition(source),
      business_knowledge: knowledgeContext(knowledge),
      deep_knowledge: deepKnowledge,
      business_plan: businessPlan ? { ...businessPlan, cases: undefined } : null,
      generated_by: 'tools/case-generator.js',
      quality_review: assessCaseQuality({ cases }),
    },
    cases,
  };
  writeDocument(outputFile, output);
  return { outputFile, caseCount: cases.length, classification, coverage, atomicPlan, knowledgePlan, businessPlan, mode };
}

function main() {
  const cli = args(process.argv.slice(2));
  if (cli._[0] !== 'generate' || !cli.input || !cli.output) {
    console.log('Usage: node tools/case-generator.js generate --input <case-source.json> --output <case-source.json> [--mode business-knowledge-plan|atomic-plan|knowledge-plan] [--project-config <file>] [--knowledge <file>] [--deep-knowledge-registry <file>]');
    process.exitCode = 1;
    return;
  }
  const result = generateCaseSource(path.resolve(cli.input), path.resolve(cli.output), { projectConfig: cli['project-config'], knowledge: cli.knowledge, mode: cli.mode, deepKnowledgeRegistry: cli['deep-knowledge-registry'] });
  console.log(JSON.stringify({
    output: result.outputFile,
    mode: result.mode,
    case_count: result.caseCount,
    target_system: result.classification.target_system,
    coverage: result.coverage.summary,
    atomic_plan: result.atomicPlan.summary,
    knowledge_plan: result.knowledgePlan?.summary || null,
    business_plan: result.businessPlan?.summary || null,
  }, null, 2));
}

if (require.main === module) main();
module.exports = { generateCaseSource, buildScope, atomicCase, loadKnowledgeForCase, knowledgeContext };
