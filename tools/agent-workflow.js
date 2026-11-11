'use strict';
const fs = require('node:fs'), path = require('node:path');
const { ROOT, TASKS_ROOT, readDocument, writeDocument, sha256File, hashDefinition, resolveProjectPath, id } = require('./common');
const { inspectUnderstanding, caseDesignRevision } = require('./requirement-understanding');
const { contractIssues } = require('./requirement-contract');
const { executableIssues, selectCases } = require('./case-source');
const { actionValidationIssues } = require('./action-contract');
const coverage = require('./business-coverage');
const stages = ['evidence', 'rules', 'cases', 'bound', 'task', 'run', 'diagnosis'];
const stageOrder = state => state.workflow_version >= 2 ? ['evidence','knowledge', ...(state.code_assistance?.enabled ? ['code'] : []), ...(state.workflow_version >= 3 ? ['scope'] : []),'rules','cases','bound','task','run','diagnosis','feedback'] : stages;
const cmd = (tool, ...args) => ({ cwd: ROOT, argv: ['node', path.join(ROOT, 'tools', tool), ...args] });
const own = file => resolveProjectPath(file);
const errorCode = e => String(e?.message || '').match(/^[A-Z][A-Z0-9_]+/)?.[0] || 'WORKFLOW_CHECK_FAILED';

function load(file) {
  const value = readDocument(own(file));
  if (![1,2,3].includes(value.workflow_version) || !value.artifacts || !value.workflow_id) throw Error('INVALID_AGENT_WORKFLOW');
  return value;
}
function initWorkflow(file, options = {}) {
  file = own(file);
  fs.mkdirSync(path.dirname(file), { recursive: true }); const release = lock(file);
  try {
    if (fs.existsSync(file)) throw Error('WORKFLOW_ALREADY_EXISTS');
    const useCode = options['with-code'] === true || options['with-code'] === 'true' || options['code-config'];
    const codeConfig = useCode ? require('./code-assistance').loadConfig(options['code-config']) : null;
    const value = { workflow_version: 3, workflow_id: id('AGENT'), goal: options.goal || '执行已授权范围的测试',
      requirement_url: options.url || null, artifacts: {}, history: [], created_at: new Date().toISOString() };
    const outputOwner=require('./output-store').owner(file);
    if(outputOwner) {
      const base=path.join(ROOT,outputOwner.directory),allocate=require('./output-store').allocate;
      value.output_layout={requirement_snapshot:allocate(path.join(base,'01-requirement'),'v'),case_version:allocate(path.join(base,'03-cases'),'v')};
    }
    if (codeConfig) value.code_assistance = { enabled:true, version:1, config:{file:codeConfig.file,sha256:codeConfig.sha256} };
    writeDocument(file, value); return nextStep(file, true);
  } finally { release(); }
}
function artifact(state, stage) {
  const ref = state.artifacts[stage]; if (!ref) return null;
  const file = own(ref.file); if (!fs.existsSync(file)) throw Error('ARTIFACT_MISSING');
  if (!['run', 'task'].includes(stage) && sha256File(file) !== ref.sha256) throw Error('ARTIFACT_CHANGED');
  const value = readDocument(file);
  if (stage === 'code') {
    if (value.config?.sha256 !== state.code_assistance?.config.sha256 || value.config?.file !== state.code_assistance?.config.file) throw Error('CODE_WORKFLOW_CONFIG_MISMATCH');
    require('./code-assistance').validateReport(value);
  }
  if (stage === 'task') {
    const { taskDefinition } = require('./test-task-state');
    if (hashDefinition(taskDefinition(value)) !== ref.definition_revision || value.definition_revision !== ref.definition_revision) throw Error('TASK_DEFINITION_CHANGED');
  }
  if (stage === 'run' && (value.run_id !== ref.run_id || value.test_task_id !== state.artifacts.task.test_task_id
    || value.test_task_revision !== state.artifacts.task.definition_revision || value.case_source_revision !== 'sha256:' + state.artifacts.bound.sha256)) throw Error('RUN_IDENTITY_CHANGED');
  return value;
}
function lock(file) {
  const filename = own(file) + '.lock';
  let fd; try { fd = fs.openSync(filename, 'wx'); } catch { throw Error('WORKFLOW_BUSY_OR_INTERRUPTED'); }
  fs.writeFileSync(fd, JSON.stringify({ pid: process.pid, at: new Date().toISOString() }));
  return () => { fs.closeSync(fd); fs.unlinkSync(filename); };
}
function validateArtifact(state, stage, file) {
  const value = readDocument(file), refs = state.artifacts;
  if (stage === 'evidence' && value.operation !== 'requirement_document_fetch') throw Error('REQUIREMENT_EVIDENCE_REQUIRED');
  if (stage === 'knowledge') {
    require('./experience').validateReview(value);
    if (value.source_evidence?.file !== refs.evidence.file || value.source_evidence.sha256 !== refs.evidence.sha256) throw Error('KNOWLEDGE_MUST_REFERENCE_EVIDENCE');
  }
  if (stage === 'code') {
    require('./code-assistance').validateReport(value);
    if (!state.code_assistance?.enabled || value.config.file !== state.code_assistance.config.file || value.config.sha256 !== state.code_assistance.config.sha256) throw Error('CODE_WORKFLOW_CONFIG_MISMATCH');
    if (value.source_evidence?.file !== refs.evidence.file || value.source_evidence.sha256 !== refs.evidence.sha256
      || value.source_knowledge?.file !== refs.knowledge.file || value.source_knowledge.sha256 !== refs.knowledge.sha256) throw Error('CODE_MUST_REFERENCE_CURRENT_EVIDENCE');
    const systems = artifact(state,'knowledge').scope.systems;
    if (!Array.isArray(value.query?.systems) || systems.some(s=>!value.query.systems.includes(s)) || value.query.systems.some(s=>!systems.includes(s))) throw Error('CODE_SCOPE_MUST_MATCH_KNOWLEDGE');
  }
  if (stage === 'scope') {
    coverage.validateScope(value);
    if (!value.sources.some(ref => own(ref.file) === refs.evidence.file && ref.sha256 === refs.evidence.sha256)) throw Error('BUSINESS_SCOPE_MUST_REFERENCE_EVIDENCE');
  }
  if (stage === 'feedback') require('./experience').validateFeedback(value,state);
  if (stage === 'rules') {
    if (value.understanding_version !== 1 || !value.source_packet || own(value.source_packet.file) !== refs.evidence.file
      || value.source_packet.sha256 !== refs.evidence.sha256) throw Error('RULES_MUST_REFERENCE_REGISTERED_EVIDENCE');
    inspectUnderstanding(value, { catalogFile: file });
    if (state.workflow_version >= 3) coverage.validateRuleExclusions(artifact(state, 'scope'), value);
  }
  if (['cases', 'bound'].includes(stage)) {
    if (state.workflow_version >= 3) {
      const report = coverage.auditCoverage(artifact(state, 'scope'), value);
      if (report.issues.length) throw Error('BUSINESS_COVERAGE_GAPS: ' + report.issues.join(','));
    }
    if (!value.cases?.length || new Set(value.cases.map(c => c.case_id)).size !== value.cases.length) throw Error('UNIQUE_GENERATED_CASES_REQUIRED');
    for (const c of value.cases) if (c.metadata?.understanding_version !== 1 || own(c.metadata.understanding_catalog) !== refs.rules.file
      || contractIssues(c.metadata.requirement_contract).length || c.metadata.design_revision !== caseDesignRevision(c)) throw Error('CURRENT_REVIEWED_CASE_DESIGN_REQUIRED');
    if (state.workflow_version >= 2) {
      const packet=artifact(state,'knowledge');
      for (const d of packet.review.decisions.filter(d=>d.decision==='adopt')) {
        const snapshot=packet.candidates.find(c=>c.id===d.id), use=value.metadata?.experience_usage?.find(u=>u.id===d.id);
        if (!use || use.revision!==snapshot.revision || !use.application || !use.case_ids?.length || use.case_ids.some(id=>!value.cases.some(c=>c.case_id===id))) throw Error('ADOPTED_EXPERIENCE_CASE_USAGE_REQUIRED');
      }
    }
    if (stage === 'bound') {
      const original = artifact(state, 'cases');
      if (value.metadata?.binding_review?.source_revision !== 'sha256:' + refs.cases.sha256) throw Error('BOUND_SOURCE_REVISION_MISMATCH');
      const bound = value.metadata.binding_review.bound_case_ids;
      if (!Array.isArray(bound) || !bound.length) throw Error('BOUND_CASE_IDS_REQUIRED');
      for (const id of bound) {
        const c = value.cases.find(c => c.case_id === id), prior = original.cases.find(c => c.case_id === id);
        if (!c || !prior || c.metadata.binding_status !== 'bound' || c.metadata.design_revision !== prior.metadata.design_revision
          || executableIssues(c).length || actionValidationIssues(c.actions).length) throw Error('EXECUTABLE_BOUND_CASE_REQUIRED');
      }
    }
  }
  if (stage === 'task') {
    const { loadTestTask } = require('./test-task-state'); const task = loadTestTask(file);
    if (file !== own(require('./output-store').taskFile(task.test_task_id))) throw Error('REGISTERED_TEST_TASK_REQUIRED');
    if (own(task.case_source.ref) !== refs.bound.file || task.case_source.revision !== 'sha256:' + refs.bound.sha256) throw Error('TASK_BOUND_SOURCE_MISMATCH');
    const selected = selectCases(artifact(state, 'bound'), task.selection), ids = artifact(state, 'bound').metadata.binding_review.bound_case_ids;
    if (!selected.length || selected.some(c => !ids.includes(c.case_id))) throw Error('TASK_SELECTS_UNBOUND_CASE');
    if (state.workflow_version >= 3) {
      const report = coverage.auditCoverage(artifact(state, 'scope'), artifact(state, 'bound'), selected.map(c => c.case_id));
      if (report.issues.length) throw Error('BUSINESS_COVERAGE_GAPS: ' + report.issues.join(','));
    }
    return { definition_revision: task.definition_revision, test_task_id: task.test_task_id };
  }
  if (stage === 'run') {
    const run = require('./run-state').loadRun(file), task = artifact(state, 'task');
    if (run.test_task_id !== task.test_task_id || run.test_task_revision !== state.artifacts.task.definition_revision
      || run.case_source_revision !== 'sha256:' + refs.bound.sha256) throw Error('RUN_TASK_REVISION_MISMATCH');
    return { run_id: run.run_id };
  }
  if (stage === 'diagnosis') {
    const run = artifact(state, 'run');
    if (run.status !== 'completed' || value.run_id !== run.run_id || value.run_revision !== sha256File(refs.run.file)
      || !value.reviewer || !Array.isArray(value.findings) || !value.findings.length || !Array.isArray(value.limitations)) throw Error('CURRENT_RUN_DIAGNOSIS_REQUIRED');
    const selected = selectCases(artifact(state, 'bound'), artifact(state, 'task').selection);
    if (selected.some(c => !value.findings.some(f => f.case_id === c.case_id))) throw Error('DIAGNOSIS_SELECTED_CASES_REQUIRED');
    for (const f of value.findings) {
      if (!selected.some(c => c.case_id === f.case_id) || !f.test_goal || !f.expected || !f.actual || !f.reason
        || !f.evidence?.length || !f.evidence.some(e => e.file && own(e.file) === refs.run.file)
        || f.evidence.some(e => !e.file || !e.sha256 || !fs.existsSync(own(e.file)) || sha256File(own(e.file)) !== e.sha256)) throw Error('TRACEABLE_DIAGNOSIS_REQUIRED');
    }
  }
  return {};
}
function recordArtifact(file, stage, artifactFile) {
  file = own(file); const release = lock(file);
  try {
    const state = load(file), stages = stageOrder(state), index = stages.indexOf(stage);
    if (index < 0) throw Error('UNKNOWN_WORKFLOW_STAGE');
    for (const prior of stages.slice(0, index)) if (!state.artifacts[prior]) throw Error('PREVIOUS_STAGE_REQUIRED'); else artifact(state, prior);
    const existingRun = state.artifacts.run && artifact(state, 'run');
    if (existingRun && (['running', 'interrupted', 'error'].includes(existingRun.status) || existingRun.cursor?.reconcile_required
      || state.execution && existingRun.status !== 'completed')) throw Error('EXECUTION_RECONCILIATION_REQUIRED');
    artifactFile = own(artifactFile);
    const identity = validateArtifact(state, stage, artifactFile);
    if (state.artifacts[stage]?.sha256 === sha256File(artifactFile)) return { ...nextStep(file, true), recorded: { stage, file: artifactFile, changed: false } };
    const invalidated = Object.fromEntries(Object.entries(state.artifacts).filter(([name]) => stages.indexOf(name) >= index));
    if (Object.keys(invalidated).length) state.history.push({ at: new Date().toISOString(), invalidated, previous_execution: state.execution || null });
    for (const name of stages.slice(index)) delete state.artifacts[name];
    delete state.preflight; delete state.execution;
    const snapshot = path.join(path.dirname(file), 'receipts', `${stage}-${id('RECEIPT')}.json`);
    fs.mkdirSync(path.dirname(snapshot), { recursive: true }); fs.copyFileSync(artifactFile, snapshot);
    state.artifacts[stage] = { file: artifactFile, sha256: sha256File(artifactFile), snapshot_file: snapshot, ...identity };
    writeDocument(file, state); return { ...nextStep(file, true), recorded: { stage, file: artifactFile, changed: true } };
  } finally { release(); }
}
function runtimeFingerprint(state) {
  require('./integrations/tapd').loadEnvFile();
  const task = artifact(state, 'task');
  const environment = process.env.PLAYWRIGHT_ENV_FILE || path.join(ROOT, 'environments', `${task.environment_ref}.json`);
  return hashDefinition({ engine: require('./runtime-version').runtimeVersion(), bound: state.artifacts.bound.sha256, task: state.artifacts.task.definition_revision, run: state.artifacts.run.run_id,
    environment: fs.existsSync(environment) ? sha256File(environment) : null,
    env_file: fs.existsSync(path.join(ROOT, '.env')) ? sha256File(path.join(ROOT, '.env')) : null,
    project: require('./project-config').loadSystemCatalog(),
    runtime: Object.fromEntries(Object.entries(process.env).filter(([k]) => /^(PLAYWRIGHT_|HARNESS_|MARKET_|DB_|MYSQL_)/.test(k))) });
}
function preflightIssues(result) {
  return [...(result?.dry_run !== true ? ['DRY_RUN_EVIDENCE_REQUIRED'] : []),
    ...(!Array.isArray(result?.results) || !result.results.length ? ['NONEMPTY_SELECTION_REQUIRED'] : result.results.some(r => r.executable !== true) ? ['NON_EXECUTABLE_CASES'] : []),
    ...(result?.business_review?.blocked ? ['RULE_TRACE_REVIEW_REQUIRED'] : [])];
}
function nextStep(file, ignoreLock = false) {
  file = own(file);
  const s = load(file), dir = path.dirname(file);
  let businessCoverage = null, generationReview = null;
  const reply = (status, stage, instruction, commands = [], extra = {}) => ({ operation: 'agent_workflow_next', status, stage,
    instruction, commands, workflow: file, business_coverage: businessCoverage, generation_review: generationReview,
    code_assistance: s.code_assistance?.enabled ? {enabled:true,evidence:s.artifacts.code||null,note:'代码仅辅助定位、影响分析和用例设计；预期以需求为准，部署与实际页面另行核验。'} : {enabled:false},
    business_coverage_gate: s.workflow_version >= 3 ? 'required' : 'legacy-not-enforced', requires_agent: status !== 'COMPLETE', ...extra });
  if (!ignoreLock && fs.existsSync(file + '.lock')) return reply('BUSY_OR_INTERRUPTED', 'reconcile', '工作流正在处理或异常退出留下锁；检查进程和Run现场，不重复发起执行。');
  const stages = stageOrder(s);
  const context = hashDefinition({ sources: Object.fromEntries(['evidence', 'knowledge', 'code', 'scope', 'rules', 'cases', 'bound'].map(k => [k, s.artifacts[k]?.sha256 || null])), run: s.artifacts.run?.run_id || null }).slice(7, 19);
  const outputOwner=require('./output-store').owner(file);
  const f = name => {
    if(!outputOwner) return path.join(dir, 'work-' + context, name);
    const base=path.join(ROOT,outputOwner.directory);
    if(name==='document.json') return path.join(s.output_layout?.requirement_snapshot || path.join(base,'01-requirement'),name);
    if(['generation.json','cases.json','bound.json','bindings.json','design-plan.json','designed-cases.json'].includes(name)) {
      if(s.output_layout?.case_version) return path.join(s.output_layout.case_version,name);
      // Reuse a draft, allocate the next version only after that draft is bound.
      const casesDir=path.join(base,'03-cases');fs.mkdirSync(casesDir,{recursive:true});
      const versions=fs.readdirSync(casesDir).filter(n=>/^v\d{3}$/.test(n)).sort();
      let version=versions.at(-1)||'v001';
      if(s.artifacts.bound) version='v'+String(Number(version.slice(1))+1).padStart(3,'0');
      return path.join(casesDir,version,name);
    }
    return path.join(dir,name);
  };
  try {
    for (const stage of stages) if (s.artifacts[stage]) artifact(s, stage);
    if (!s.artifacts.evidence) return reply('ACTION_REQUIRED', 'fetch', '读取需求，检查退出码及正文缺口，然后record evidence。', s.requirement_url ? [cmd('requirement-cli.js', 'fetch', '--url', s.requirement_url, '--output', f('document.json'))] : [], { needs: s.requirement_url ? [] : ['提供需求链接，或登记已读取的本地证据JSON'] });
    const evidence = artifact(s, 'evidence');
    if (!evidence.requirement_documents?.some(d => d.content)) return reply('BLOCKED', 'fetch', '未取得正文。按error_detail检查本项目配置、文档权限或连接，不能按需求已读处理。');
    if (s.workflow_version >= 2 && !s.artifacts.knowledge) return reply('ANALYST_ACTION_REQUIRED','knowledge',
      '先按docs/generation-review.md读取业务知识索引及适用主题/测试方法，记录来源、采用范围及未读缺口；再确定系统、业务线、页面和角色范围，检索经验并逐项登记adopt/reference/reject。经验为0只表示经验无匹配，不代表业务知识已阅读。用户纠正先capture成候选。',
      [cmd('experience-cli.js','retrieve','--query',s.goal,'--scope',f('scope.json'),'--evidence',s.artifacts.evidence.file,'--output',f('knowledge.json'))],{knowledge_output:f('knowledge.json'),scope_output:f('scope.json'),business_knowledge_review:{instruction_document:'docs/generation-review.md',output_field:'business_knowledge_review',status:'agent-reading-required'}});
    if (s.workflow_version >= 2) require('./experience').validateReview(artifact(s,'knowledge'));
    if (s.code_assistance?.enabled && !s.artifacts.code) return reply('ANALYST_ACTION_REQUIRED','code',
      '按本地代码配置收集本次系统的路由、接口、数据依赖及变更候选；Agent实际阅读相关代码并逐项审阅。源码不替代需求预期，部署版本仍需运行环境证据。代码路径和报告只保存在本地任务目录。',
      [cmd('code-assist-cli.js','collect','--workflow',file,'--query',f('code-query.json'),'--output',f('code-evidence.json'))],
      {code_query_output:f('code-query.json'),code_output:f('code-evidence.json'),query_systems:artifact(s,'knowledge').scope.systems,query_fields:{terms:'填写实际页面路由、接口路径及业务模块标识；字面检索不代表语义确认'},review_kinds:require('./code-assistance').REVIEW_KINDS});
    if (s.workflow_version >= 3) {
      if (!s.artifacts.scope) return reply('ANALYST_ACTION_REQUIRED', 'scope',
        '依据需求与已读业务知识登记业务阶段范围；已启用代码辅助时结合审阅发现列出依赖与回归方向，缺资源保留阻塞，精确记录排除依据。见docs/business-coverage.md。',
        [cmd('agent-workflow-cli.js', 'record', '--workflow', file, '--stage', 'scope', '--file', f('business-scope.json'))], { scope_output: f('business-scope.json'), profiles: coverage.profiles });
      const scope = artifact(s, 'scope'); coverage.validateScope(scope);
      if (s.artifacts.rules) coverage.validateRuleExclusions(scope, artifact(s, 'rules'));
      if (s.artifacts.cases) {
        const source = artifact(s, s.artifacts.bound ? 'bound' : 'cases');
        const selected = s.artifacts.task ? selectCases(source, artifact(s, 'task').selection).map(c => c.case_id) : undefined;
        businessCoverage = coverage.auditCoverage(scope, source, selected);
        if (businessCoverage.issues.length) return reply('BUSINESS_COVERAGE_GAPS', 'coverage', '????????????????????????????????????');
      }
    }
    if (!s.artifacts.rules) return reply('ANALYST_ACTION_REQUIRED', 'understand', '初始化规则清单，Agent实际阅读正文、原型后填写规则；明确规则自行审阅，实际歧义才询问用户。', [cmd('requirement-cli.js', 'rules-init', '--evidence', s.artifacts.evidence.file, '--output', f('rules.json'))]);
    const catalog = artifact(s, 'rules'), { report } = inspectUnderstanding(catalog, { catalogFile: s.artifacts.rules.file });
    const eligibleRules = report.rules.filter(r => r.status === 'confirmed').map(r => r.id);
    if (!eligibleRules.length) return reply('NEEDS_RULE_REVIEW', 'understand', '当前没有可正式验收的规则。按规则缺口补充审阅或提出具体业务问题；全部执行不代表业务确认。', [cmd('requirement-cli.js', 'rules-check', '--file', s.artifacts.rules.file)], { rule_issues: report.rules, questions: (catalog.open_questions || []).filter(q => q.status !== 'resolved').map(q => ({ id: q.id, question: q.question, rule_ids: q.rule_ids })) });
    if (!s.artifacts.cases) return reply('ANALYST_ACTION_REQUIRED', 'generate', '按docs/generation-review.md先划分等价类并选代表值，再补边界、实现分支及必要组合；共用逻辑复用样本，一次流程可核对多个对象。对照原始需求与知识复核，在metadata.generation_review版本2中登记清单和test_selection，说明重复用例的新增价值。框架提示遗漏与重复候选，允许保存草稿；待确认项保留无动作方向。', [cmd('case-generator.js', 'generate', '--input', f('generation.json'), '--output', f('cases.json'))], { eligible_rule_ids: eligibleRules, generation_metadata: { rule_catalog: s.artifacts.rules.file, generate_from_rule_catalog: true }, generation_review_document:'docs/generation-review.md' });
    const cases = artifact(s, 'cases');
    generationReview = require('./generation-review').auditGenerationReview(cases, cases.cases, { baseDir: path.dirname(s.artifacts.cases.file) });
    const reviewedCases=cases.cases.filter(c=>c.metadata.design_status==='reviewed');
    const designed=reviewedCases.filter(c=>!c.metadata.test_design_required || !require('./test-design').designIssues(c).length);
    if (!s.artifacts.bound && reviewedCases.length && !designed.length) return reply('ANALYST_ACTION_REQUIRED','design',
      '规则已审阅但测试设计未就绪。按docs/business-test-design.md选择专项方法并登记检查项；建立本地资源依赖与核验记录。逐步骤补齐对象、输入、前提、完成条件、独立预期、证据和停止条件，审阅后生成新版本并重新record cases，再绑定动作。',
      [cmd('case-cli.js','design','--input',s.artifacts.cases.file,'--plan',f('design-plan.json'),'--output',f('designed-cases.json'))],
      {case_source_revision:'sha256:'+s.artifacts.cases.sha256,design_issues:reviewedCases.map(c=>({case_id:c.case_id,issues:require('./test-design').designIssues(c)}))});
    if (!s.artifacts.bound) return reply('ANALYST_ACTION_REQUIRED', 'bind', '在正确页面观察控件并选择定位器，准备独立样本和预期，填写动作及断言审核文件；无法定位或无数据时保留阻塞，不改预期凑通过。', [cmd('case-cli.js', 'bind', '--input', s.artifacts.cases.file, '--bindings', f('bindings.json'), '--output', f('bound.json'))], { eligible_case_ids: cases.cases.filter(c => c.metadata.design_status === 'reviewed').map(c => c.case_id) });
    const bound = artifact(s, 'bound');
    if (bound.cases.some(c => contractIssues(c.metadata.requirement_contract).length)) throw Error('BOUND_RULE_SOURCE_CHANGED');
    if (!s.artifacts.task) return reply('ANALYST_ACTION_REQUIRED', 'task', '准备环境、账号、样本和任务文件；只选择已绑定用例。授权范围来自用户和任务策略，不由流程入口自动扩大。记录tasks create返回的task.yaml。', [cmd('test-task-cli.js', 'create', '--file', f('task-plan.json'))], { bound_case_ids: bound.metadata.binding_review.bound_case_ids });
    const task = artifact(s, 'task');
    if (task.status === 'cancelled') return reply('BLOCKED', 'task', '任务已取消，不继续执行。');
    if (!s.artifacts.run) return reply('ACTION_REQUIRED', 'run', '创建Run并登记返回的run.yaml。', [cmd('run-cli.js', 'create', '--task', s.artifacts.task.file)]);
    const run = artifact(s, 'run');
    if (run.cursor?.reconcile_required || ['running', 'interrupted', 'error', 'cancelled'].includes(run.status) || s.execution && run.status !== 'completed') return reply('RECONCILIATION_REQUIRED', 'diagnose', '先核对现场、未完成写入和清理状态；不自动重放创建动作。根据诊断决定修复绑定或新建回归Run。', [], { run_id: run.run_id, run_status: run.status, code: s.execution?.error_code,
      recovery: /AUTH|LOGIN|ACCOUNT|SESSION/.test(s.execution?.error_code || '') ? '先检查任务账号别名、环境登录态和已有安全配置；确实缺失时，具体说明哪个系统账号用于什么操作。' : '阅读Run和已有报告，区分配置、数据、页面变化或业务断言问题；原因未核实前保留待查，不直接归因产品缺陷。' });
    if (run.status === 'planned') {
      if (!s.preflight || s.preflight.fingerprint !== runtimeFingerprint(s)) return reply('ACTION_REQUIRED', 'preflight', '通过当前任务的dry-run与可执行性检查后才可执行；dry-run成功不代表业务通过。', [cmd('agent-workflow-cli.js', 'preflight', '--workflow', file)]);
      if (!fs.existsSync(own(s.preflight.file)) || sha256File(own(s.preflight.file)) !== s.preflight.sha256) throw Error('PREFLIGHT_EVIDENCE_CHANGED');
      if (readDocument(s.preflight.file).passed !== s.preflight.passed) throw Error('PREFLIGHT_STATE_MISMATCH');
      if (!s.preflight.passed) return reply('PREFLIGHT_FAILED', 'preflight', '预检存在不可执行用例。读取预检记录，修复相应数据、配置或绑定并重新登记；不进入实际执行。', [], { evidence_file: s.preflight.file });
      return reply('EXECUTION_READY', 'execute', '预检通过。仅按已授权任务执行；执行失败后进入诊断，不自动重试。', [cmd('agent-workflow-cli.js', 'execute', '--workflow', file)]);
    }
    if (run.status !== 'completed') return reply('BLOCKED', 'run', 'Run状态不支持继续，先核对现场。');
    const summary = require('./run-state').summarizeRun(run);
    if (!s.artifacts.diagnosis) return reply('ANALYST_ACTION_REQUIRED', 'diagnose', '读取本Run报告及截图/差异。逐用例说明测什么、失败到哪步、预期与实际、已证实原因与待查项；定位器修复不能改变规则或页面范围。', [cmd('run-cli.js', 'report', '--run', s.artifacts.run.file)], { run_id: run.run_id, run_revision: sha256File(s.artifacts.run.file), execution_outcome: summary.outcome, business_counts: summary.business_verification?.counts, diagnosis_output: f('diagnosis.json'),
      failures: Object.entries(run.results || {}).flatMap(([case_id, result]) => { const attempt = result.attempts?.at(-1); return attempt && attempt.outcome !== 'PASS' ? [{ case_id, outcome: attempt.outcome, failed_step: attempt.actual?.failed_step, failed_action: attempt.actual?.failed_action, evidence_files: attempt.evidence || [] }] : []; }) });
    if (s.workflow_version >= 2 && !s.artifacts.feedback) return reply('ANALYST_ACTION_REQUIRED','feedback',
      '对本次采用或参考的经验逐项回流supported/contradicted/inconclusive/not-applicable，引用当前Run证据；没有使用项也登记原因。新增指导保存候选，发布另行审阅，单次PASS不自动升级或扩大范围。',[],
      {run_id:run.run_id,run_revision:sha256File(s.artifacts.run.file),knowledge_revision:s.artifacts.knowledge.sha256,feedback_output:f('feedback.json'),execution_outcome:summary.outcome});
    return reply('COMPLETE', 'complete', '已完成所登记范围的执行、诊断及所需经验回流；向用户说明结果、证据和剩余缺口。失败不会因流程完成而变成通过。', [], { run_id: run.run_id, execution_outcome: summary.outcome, business_counts: summary.business_verification?.counts, requirement_inventory_complete: report.inventory_complete, diagnosis_file: s.artifacts.diagnosis.file,
      experience_review: s.artifacts.knowledge || null, experience_feedback:s.artifacts.feedback || null, legacy_without_experience_gate:s.workflow_version===1 });
  } catch (e) { return reply('NEEDS_REVIEW', 'repair', '登记证据已变化、缺失或不再有效。先审阅实际变更，再record对应阶段；下游引用会保留历史并失效。', [], { code: errorCode(e) }); }
}

async function preflightWorkflow(file) {
  file = own(file); const release = lock(file);
  try {
    const step = nextStep(file, true); if (!['preflight'].includes(step.stage)) throw Error('WORKFLOW_NOT_READY_FOR_PREFLIGHT');
    const state = load(file), result = await require('./playwright-runner').executeRun({ runFile: state.artifacts.run.file, dryRun: true });
    const issues = preflightIssues(result), passed = !issues.length;
    const output = path.join(path.dirname(file), `preflight-${Date.now()}.json`); writeDocument(output, { ...result, passed, issues });
    state.preflight = { file: output, sha256: sha256File(output), passed, fingerprint: runtimeFingerprint(state) }; writeDocument(file, state);
    return nextStep(file, true);
  } finally { release(); }
}
async function executeWorkflow(file) {
  file = own(file); const release = lock(file);
  try {
    if (nextStep(file, true).status !== 'EXECUTION_READY') throw Error('WORKFLOW_NOT_READY_FOR_EXECUTION');
    const state = load(file); state.execution = { dispatched_at: new Date().toISOString(), run_id: state.artifacts.run.run_id };
    writeDocument(file, state);
    try {
      await require('./playwright-runner').executeRun({ runFile: state.artifacts.run.file });
      require('./run-report').writeRunReport(state.artifacts.run.file);
    } catch (e) {
      state.execution.error_code = errorCode(e);
      try { state.execution.report_file = require('./run-report').writeRunReport(state.artifacts.run.file); } catch { state.execution.report_unavailable = true; }
      writeDocument(file, state);
    }
    return nextStep(file, true);
  } finally { release(); }
}

module.exports = { initWorkflow, recordArtifact, nextStep, preflightWorkflow, executeWorkflow, runtimeFingerprint, preflightIssues };
