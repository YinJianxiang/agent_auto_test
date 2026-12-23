'use strict';

const path = require('node:path');
const { readDocument, writeDocument, hashDefinition, atomicWrite, sha256File } = require('./common');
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
    title: `待确认测试方向：${point.title}`,
    steps: [point.title],
    expected: '待确认：需求尚未提供此测试方向的精确验收规则',
    actions: [],
    boundaries: [],
    metadata: {
      generated_type: 'atomic-test-point',
      verification: { level: 'observation', limitations: ['通用原子点是审核方向，不能替代有出处的业务规则'] },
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
  const store = require('./output-store');
  inputFile = store.resolve(inputFile);
  outputFile = store.resolve(outputFile);
  const inputRef = ref => require('./common').artifactPath(ref, path.dirname(inputFile));
  const source = readDocument(inputFile);
  // Freeze local review references relative to the input, since outputs may be
  // saved in a different directory and later re-audited by the workflow.
  const review = source.metadata?.generation_review;
  if (Array.isArray(review?.items)) review.items = review.items.map(item => item && typeof item === 'object'
    ? { ...item, ...(Array.isArray(item.source_refs) ? { source_refs: item.source_refs.map(ref => ref && typeof ref.file === 'string'
      && !/^[a-z]+:\/\//i.test(ref.file) ? { ...ref, file: inputRef(ref.file) } : ref) } : {}) } : item);
  const profileRef = source.metadata?.test_design_profile;
  if (profileRef) {
    if (source.metadata?.scenario_matrix || source.metadata?.rule_scenarios) throw Error('TEST_DESIGN_PROFILE_CONFLICT');
    const profileFile = inputRef(profileRef);
    const profile = readDocument(profileFile);
    if (profile.version !== 1) throw Error('INVALID_TEST_DESIGN_PROFILE');
    require('./scenario-matrix').validateMatrix(profile.scenario_matrix);
    source.metadata = { ...source.metadata, scenario_matrix: profile.scenario_matrix, rule_scenarios: profile.rule_scenarios,
      test_design_profile_revision: 'sha256:' + sha256File(profileFile) };
  }
  let requirementContract = null;
  let understandingCatalog = null;
  const ruleCatalogRef = options.ruleCatalog || source.metadata?.rule_catalog;
  if (ruleCatalogRef) {
    const catalog = readDocument(inputRef(ruleCatalogRef));
    if (catalog.understanding_version === 1) understandingCatalog = catalog;
    if (!Array.isArray(catalog.rules)) throw new Error('REQUIREMENT_RULE_CATALOG_INVALID');
    source.requirement_rules = catalog.rules;
    requirementContract = require('./requirement-contract').compileRequirementContract(catalog, {
      flowModules: source.metadata?.business_flow_modules, catalogFile: inputRef(ruleCatalogRef) });
    source.metadata = { ...(source.metadata || {}), rule_catalog: ruleCatalogRef,
      rule_inventory_scope: catalog.scope || 'unspecified',
      rule_inventory_complete: catalog.complete === true };
  }
  if (!requirementContract && source.requirement_rules?.length) {
    requirementContract = require('./requirement-contract').compileRequirementContract({
      rules: source.requirement_rules, complete: source.metadata?.rule_inventory_complete === true,
      documents: source.requirement_documents || [], scope: source.metadata?.rule_inventory_scope }, { flowModules: source.metadata?.business_flow_modules });
  }
  if (requirementContract) source.metadata = { ...source.metadata, rule_inventory_complete: requirementContract.inventory_complete };
  if (understandingCatalog && source.metadata?.generate_from_rule_catalog !== true) throw Error('UNDERSTANDING_GENERATION_REQUIRES_RULE_CATALOG');
  if (source.metadata?.generate_from_rule_catalog) {
    if (!ruleCatalogRef) throw new Error('RULE_CATALOG_REQUIRED_FOR_GENERATION');
    if (source.cases?.length || source.acceptanceCriteria?.length) throw new Error('RULE_CATALOG_GENERATION_REJECTS_AUTHORED_CASES');
    const generated = require('./rule-catalog-case-builder').buildCasesFromRuleCatalog(source.requirement_rules, { ...source.metadata,
      ...(understandingCatalog ? { understanding_version: 1, rule_readiness: Object.fromEntries(requirementContract.rules.map(r => [r.id, r.status])) } : {}) });
    source.cases = generated.cases;
    source.requirement_rules = generated.rules;
  }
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
  if (understandingCatalog && !['business-knowledge-plan', 'generic-harness-coverage-aware'].includes(mode)) throw Error('UNDERSTANDING_REJECTS_UNSOURCED_GENERATION_MODE');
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
  let cases = businessPlan ? businessPlan.cases : mode === 'atomic-plan'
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
  cases = cases.map(item => ({ ...item, metadata: {
    ...(item.metadata || {}),
    ...(requirementContract && !item.metadata?.rule_ids ? { rule_ids: source.requirement_rules
      .filter(rule => rule.case_ids?.includes(item.case_id)).map(rule => rule.id) } : {}),
    ...(requirementContract ? { requirement_contract: requirementContract,
      verification: item.metadata?.verification || { level: 'business', bindings: [], limitations: [] } }
      : { verification: item.metadata?.verification || { level: 'observation',
        limitations: ['未建立有出处的需求规则与独立断言；模板内容仅供审核，不能认定业务验收通过'] } }),
    context_requirements: item.metadata?.context_requirements || source.metadata?.context_requirements,
    require_context_preflight: item.metadata?.require_context_preflight ?? source.metadata?.require_context_preflight,
  } }));
  const pageIndex=options.pageIndex || source.metadata?.page_index;
  if(pageIndex) cases=require('./page-binding').attachPageBindings(cases,source,pageIndex,targetSystem);
  const flowLibrary = options.flowLibrary || source.metadata?.flow_library;
  if (flowLibrary) cases = require('./reusable-flow').attachReusableFlows(cases, source, flowLibrary, targetSystem);
  if (understandingCatalog) {
    const understanding = require('./requirement-understanding');
    cases = cases.map(item => {
      const ids = item.metadata?.rule_ids || [], rules = ids.map(id => requirementContract.rules.find(r => r.id === id));
      if (!ids.length || rules.some(rule => !rule)) throw Error(`UNDERSTANDING_CASE_RULE_REQUIRED: ${item.case_id}`);
      const scope = item.metadata?.requirement_scope;
      const reviewed = rules.every(rule => rule.status === 'confirmed');
      if (reviewed && rules.some(rule => !understanding.scopeContains(rule.scope, scope))) throw Error(`CASE_SCOPE_OUTSIDE_RULE: ${item.case_id}`);
      if (item.actions?.length) throw Error('UNDERSTANDING_ACTIONS_REQUIRE_EXPLICIT_BIND_COMMAND');
      item = { ...item, metadata: { ...item.metadata, understanding_version: 1,
        first_generation_review_required: true,
        first_generation_review_version: 2,
        first_generation_review: source.metadata?.first_generation_reviews?.[item.case_id] || item.metadata?.first_generation_review,
        test_design_required: true,
        understanding_catalog: inputRef(ruleCatalogRef),
        design_status: reviewed ? 'reviewed' : 'needs-confirmation', binding_status: reviewed ? 'unbound' : 'blocked',
        rule_definition_revisions: Object.fromEntries(rules.map(r => [r.id, r.definition_revision])) } };
      item.test_design = source.metadata?.test_designs?.[item.case_id] || {version:2,strategy:null,resources:[],resource_review:null,prerequisites:[],steps:[],review:null};
      if (item.test_design.version !== 2) throw Error('NEW_CASE_REQUIRES_TEST_DESIGN_V2');
      item.metadata.design_revision = understanding.caseDesignRevision(item);
      return item;
    });
  }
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
      knowledge_plan: knowledgePlan ? { ...knowledgePlan.summary, review_points: knowledgePlan.review_points } : null,
      source_revision: hashDefinition(source),
      business_knowledge: knowledgeContext(knowledge),
      deep_knowledge: deepKnowledge,
      business_plan: businessPlan ? { ...businessPlan, cases: undefined } : null,
      requirement_rule_coverage: require('./case-plan-coverage').auditCasePlan(source, cases),
      generation_review_audit: require('./generation-review').auditGenerationReview(source, cases, { baseDir: path.dirname(inputFile) }),
      generated_by: 'tools/case-generator.js',
      requirement_contract: requirementContract,
      quality_review: assessCaseQuality({ cases }),
      first_generation_quality: require('./first-generation-quality').audit(cases),
      page_index:pageIndex || null,
      flow_library: flowLibrary || null,
      rule_trace: (options.ruleTrace || source.metadata?.rule_trace?.manifest)
        ? require('./rule-trace').generationReview(options.ruleTrace || source.metadata.rule_trace.manifest)
        : {status:'not-evaluated',note:'未配置需求规则追溯，静态质量报告不代表业务覆盖。'},
    },
    cases,
  };
  if (review?.summary && !output.metadata.generation_review_audit.summary)
    delete review.summary;
  writeDocument(outputFile, output);
  const tableFile=outputFile+'.table.md';
  atomicWrite(tableFile,require('./case-table').renderTable(output,outputFile,'sha256:'+sha256File(outputFile)));
  return { outputFile, tableFile, caseCount: cases.length, classification, coverage, atomicPlan, knowledgePlan, businessPlan, mode, ruleTrace:output.metadata.rule_trace, generationReview:output.metadata.generation_review_audit, firstGenerationQuality: output.metadata.first_generation_quality };
}

function main() {
  const cli = args(process.argv.slice(2));
  if (cli._[0] !== 'generate' || !cli.input || !cli.output) {
    console.log('Usage: node tools/case-generator.js generate --input <case-source.json> --output <case-source.json> [--mode business-knowledge-plan|atomic-plan|knowledge-plan] [--project-config <file>] [--knowledge <file>] [--deep-knowledge-registry <file>] [--page-index <file>] [--flow-library <file>]');
    process.exitCode = 1;
    return;
  }
  const result = generateCaseSource(path.resolve(cli.input), path.resolve(cli.output), { projectConfig: cli['project-config'], knowledge: cli.knowledge, mode: cli.mode, deepKnowledgeRegistry: cli['deep-knowledge-registry'], ruleTrace: cli['rule-trace'], pageIndex:cli['page-index'], flowLibrary:cli['flow-library'], ruleCatalog:cli['rule-catalog'] });
  console.log(JSON.stringify({
    output: result.outputFile,
    table: result.tableFile,
    mode: result.mode,
    case_count: result.caseCount,
    rule_trace: result.ruleTrace,
    generation_review: result.generationReview,
    ...(result.generationReview.ready ? {} : {review_instruction: '按 skills/test-case-design/SKILL.md 独立审阅初稿，保号补漏并复查受影响处。复核后填写 summary 和 reviewed_revision（取 current_revision）。'}),
    first_generation_quality: result.firstGenerationQuality,
    target_system: result.classification.target_system,
    coverage: result.coverage.summary,
    atomic_plan: result.atomicPlan.summary,
    knowledge_plan: result.knowledgePlan?.summary || null,
    business_plan: result.businessPlan?.summary || null,
  }, null, 2));
}

if (require.main === module) main();
module.exports = { generateCaseSource, buildScope, atomicCase, loadKnowledgeForCase, knowledgeContext };
