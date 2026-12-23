'use strict';

// Local, data-only discovery. Never require a historical script or execute a
// registered capability while searching. Only allow-listed shapes leave scan().
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { ROOT, hashDefinition, sha256Bytes, parseDocument } = require('../common');
const { atomicWrite } = require('../atomic-write');
const store = require('../output-store');

const coverage = {
  module:'control', media:'bytedance', business_line:['syhplay','client_free_drama','客户端免费短剧'],
  objects:['project'], features:['warning_filter','no_recipient'], actions:['filter','alert_filter'],
  required_exclusions:['notify','real_delivery'],
  reusable_steps:['配置无收件人项目预警筛选并回显','准备隔离模拟数据','指定规则触发并核对最终项目记录','禁用与清理'],
  limits:['仅客户端免费短剧项目日数据，不依赖真实媒体账号或动作回执','不指定收件人、不发送通知、不改变真实投放'],
};
const definition = {
  coverage,
  id:'tt-control', version:1, scope:'头条管控：无收件人预警筛选、隔离模拟数据和最终记录核对',
  entry:'tools/capabilities/tt-control.js', parameters:['--parent <Run ID>', '--plan <授权参数 JSON>'],
  prerequisites:['当前环境无头登录与菜单核验','原任务与全量用例版本一致','同类型母本、新隔离分组及项目','仅预警筛选、无收件人、无真实媒体动作'],
  invalidation:['代码或验证测试变化','历史证据缺失或版本不一致','页面、接口、业务规则、隔离或清理契约变化时立即 invalidate'],
};
const modules = ['tt-page','tt-data','tt-trigger','tt-control'];
const tests = modules.map(name => `test/${name}.test.js`);
const code = ['tools/capabilities/index.js', ...modules.map(name=>`tools/capabilities/${name}.js`),
  'tools/market-session.js','tools/run-browser.js','tools/ui-wait.js','tools/data/session.js','tools/data-cli.js',
  'tools/data/config.js','tools/data/mysql.js','tools/data/mysql-plan.js','tools/tool-execution.js','ops-tools/catalog.json',
  'ops-tools/market_job/trigger_bytedance_data_control.py'];
const directory = path.join(path.dirname(store.registryFile), 'capabilities');
const file = path.join(directory, definition.id + '.json');
function check(ok, reason = 'CAPABILITY_EVIDENCE_INVALID') { if (!ok) throw Error(reason); }
function readState() {
  return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file,'utf8')) : null;
}
function save(state) {
  fs.mkdirSync(directory,{recursive:true});
  check(fs.realpathSync(directory) === directory, 'CAPABILITY_LINKED_PATH');
  atomicWrite(file, JSON.stringify(state,null,2)+'\n');
}
function revision(files) {
  return hashDefinition(files.map(name => {
    const target = path.join(ROOT,name);
    check(fs.existsSync(target) && fs.realpathSync(target) === target, 'CAPABILITY_SOURCE_MISSING');
    return [name, sha256Bytes(fs.readFileSync(target))];
  }));
}

// Compare identities privately (including multiplicity), never publish values.
function objects(rows) {
  return hashDefinition(rows.map(row => {
    check(row.rule_id != null && row.project_id != null && row.do_type != null);
    return [row.rule_id,row.project_id,row.do_type].map(String).join(':');
  }).sort());
}
function auditGroup(form, events, receipt, invocation, verification, caseId) {
  const stages = events.map(e => e.stage);
  const sequence = ['confirm-intent','save-response','saved','config','reopened','trigger-preview','insert-intent',
    'insert','owned','readback-ok','dispatch-intent','dispatch','records','final','disable-intent','disabled','cleanup','cleaned'];
  const normalized = stages.filter((stage,i) => stage !== 'cleanup' || stages[i-1] !== 'cleanup');
  if (normalized[3] === 'edit-before' && normalized[4] === 'edit-after') normalized.splice(3,2);
  check(hashDefinition(normalized) === hashDefinition(sequence));
  const at = name => events[stages.indexOf(name)];
  const id = at('saved').id;
  check(id && at('save-response').code === 200 && form.status === 'PASS' && form.attemptedWrites?.length === 0);
  for (const stage of ['config','reopened','dispatch-intent','disable-intent','disabled']) check(String(at(stage).id) === String(id));
  const cleanup = events.filter(e=>e.stage==='cleanup');
  check(cleanup.length === at('cleaned').count && cleanup.every(e=>e.status==='SUCCEEDED'));
  for (const stage of ['trigger-preview','insert','dispatch']) check(at(stage).status==='SUCCEEDED');
  check(invocation.status === 'SUCCEEDED' && invocation.tool === 'bytedance-control-trigger' &&
    invocation.context.case_id === caseId && !invocation.reconciliation_required);
  check(receipt.operation === 'trigger_bytedance_data_control' && receipt.dry_run === false && receipt.ok === true &&
    receipt.request_count === 1 && receipt.reconciliation_required === false && receipt.rule_ids?.length === 1 &&
    String(receipt.rule_ids[0]) === String(id));
  check(verification.clean.rows.length===0 && verification.messages.rows.length===0 &&
    verification.rules.rows.some(row=>String(row.id)===String(id) && String(row.status)==='2'));
  const final = at('final').final;
  check(Array.isArray(final) && final.length && final.every(row=>String(row.rule_id)===String(id)));
  for (const field of ['hits','cross']) check(objects(verification[field].rows.filter(row=>String(row.rule_id)===String(id)))===objects(final));
  return id;
}

function scan(runId) {
  check(typeof runId === 'string' && Object.hasOwn(store.registry().runs,runId), 'CAPABILITY_RUN_NOT_REGISTERED');
  const runFile = store.runFile(runId), owner = store.owner(runFile);
  check(owner);
  const root = path.resolve(ROOT,owner.directory) + path.sep;
  const pins = new Map();
  function read(ref, kind = 'document', expected) {
    const target = store.resolve(ref);
    check(target.startsWith(root) && fs.realpathSync(target) === target);
    const bytes = fs.readFileSync(target), sha = sha256Bytes(bytes);
    if (expected !== undefined) check(sha === expected, 'CAPABILITY_DIGEST_MISMATCH');
    pins.set(target,sha);
    if (kind === 'hash') return sha;
    const text = bytes.toString('utf8').replace(/^\uFEFF/,'');
    return kind === 'events' ? text.trim().split(/\r?\n/).map(JSON.parse) : parseDocument(target,text);
  }
  function screenshot(ref, parent) {
    check(ref?.file && ref.sha256);
    read(path.resolve(path.dirname(store.resolve(parent)),ref.file),'hash',ref.sha256);
  }
  const r = read(runFile);
  check(r.run_id===runId && r.status==='completed' && !r.cursor?.reconcile_required && r.summary?.outcome==='PASS' &&
    r.summary.all_finished && ['cleaned','not-required'].includes(r.summary.cleanup_status) &&
    ['cleaned','not-required'].includes(r.summary.resource_cleanup_status),'CAPABILITY_RUN_NOT_VERIFIED');
  const task = read(store.taskFile(r.test_task_id));
  check(task.test_task_id===r.test_task_id && task.definition_revision===r.test_task_revision &&
    hashDefinition(require('../test-task-state').taskDefinition(task))===r.test_task_revision &&
    task.case_source.revision===r.case_source_revision,'CAPABILITY_TASK_CHANGED');
  check(/^sha256:[0-9a-f]{64}$/.test(r.case_source_revision));
  const source = read(task.case_source.ref,'document',r.case_source_revision.slice(7));
  const cases = require('../case-source').selectCases(source,task.selection);
  check(cases.length===r.summary.total && cases.length===Object.keys(r.results).length &&
    new Set(cases.map(c=>c.case_id)).size===cases.length && cases.length===r.summary.counts.PASS);
  const counts = new Map(), rules = new Set();
  const count = shape => counts.set(shape,(counts.get(shape)||0)+1);
  const completed=[];
  let snapshot;
  for (const {case_id:caseId,actions,metadata} of cases) {
    const a = r.results[caseId]?.attempts.at(-1);
    check(a?.outcome==='PASS' && a.completed_at && a.checkpoint==='effect_confirmed' && a.evidence_mode==='live' &&
      r.summary.case_outcomes[caseId]==='PASS' && a.evidence?.length);
    const refs = a.evidence;
    const chain=refs.find(f=>path.basename(f)==='chain.jsonl');
    if(chain) {
      check(store.resolve(chain).startsWith(path.dirname(runFile)+path.sep));
      const events=read(chain,'events');
      check(events.at(-1)?.stage==='case-end' && events.at(-1).outcome==='PASS' && !events.some(e=>e.stage==='failure'));
      const shots=events.filter(e=>e.stage==='screenshot');
      check(shots.length && shots.every(e=>path.dirname(store.resolve(e.file))===path.dirname(store.resolve(chain))));
      for(const shot of shots) screenshot(shot,chain);
      const rounds=a.actual?.rounds;
      check(Array.isArray(rounds) && rounds.length===metadata.rounds.length);
      if(!rounds.length) {
        check(events.some(e=>e.stage==='page-verified' && e.evidence.status==='PASS' && e.evidence.examples.length));
        count('page → assert → screenshot');
        continue;
      }
      check(a.actual.business_resources?.status==='cleaned');
      snapshot ??= read(path.join(path.dirname(runFile),'final-check.json'));
      for(const [i,r] of rounds.entries()) {
        const spec=metadata.rounds[i];
        check(r.key===`${caseId}-${spec.round}` && !rules.has(String(r.id)));
        const m=read(path.join(path.dirname(runFile),'tt-data',r.key+'.json'));
        check(m.status==='CLEANED' && m.runId===runId && m.cleanup && String(m.ruleId)===String(r.id));
        check(hashDefinition(spec.expected.map(k=>m.byAlias[k]))===hashDefinition(r.expectedIds));
        for(const stage of ['saved','reopened','disabled']) check(events.some(e=>e.stage===stage && String(e.id)===String(r.id)));
        for(const [ref,dry] of [[r.preview,true],[r.receipt,false]]) {
          const inv=read(path.join(path.dirname(store.resolve(ref)),'invocation.json'));
          const sha=inv.artifacts.find(x=>x.file==='receipt.json')?.sha256;
          check(sha && inv.context.run_id===runId && inv.context.case_id===caseId && inv.context.step_id===r.key && inv.status==='SUCCEEDED');
          const receipt=read(ref,'document',sha);
          check(receipt.ok && receipt.dry_run===dry && receipt.request_count===(dry?0:1) &&
            receipt.rule_ids.length===1 && String(receipt.rule_ids[0])===String(r.id));
        }
        rules.add(String(r.id));completed.push({...r,date:m.rows[0].cdate});
        count('form → save → reopen → preview → prepare → readback → trigger → records → verify → disable → cleanup');
      }
      continue;
    }
    if (a.actual?.action_results?.length) {
      check(actions.length===a.actual.action_results.length && actions.length>1);
      for (const ref of refs) read(ref,'hash');
      const shape = actions.map((action,i) => {
        const result=a.actual.action_results[i];
        check(result.index===i && result.execution_status==='passed' && result.action_revision===hashDefinition(action) &&
          result.action===action.action && require('../action-contract').SUPPORTED_ACTIONS.has(action.action));
        return action.action;
      });
      check(shape.some(name=>/^(expect-|assert-)/.test(name)));
      count(shape.join(' → '));
      continue;
    }
    // Legacy evidence adapter: the historical case inventory contains placeholder
    // actions. Use actual linked screenshots, audit JSONL and receipts instead.
    const first = read(refs[0]);
    if (refs.length === 1) {
      check(first.result==='PASS' && first.run_id===runId && first.case_id===caseId && first.screenshots?.length);
      for (const shot of first.screenshots) screenshot(shot,refs[0]);
      count('page → assert → screenshot');
      continue;
    }
    check((refs.length-1)%3===0 && a.actual.business_resources?.status==='cleaned');
    for (let i=1;i<refs.length;i+=3) {
      const form=read(refs[i]), events=read(refs[i+1],'events');
      check(form.run_id===runId && form.case_id===caseId && form.key===path.basename(refs[i+1],'.jsonl'));
      for (const shot of [form.actionScreenshot,form.conditionScreenshot]) screenshot(shot,refs[i]);
      if (form.clearScreenshot) screenshot(form.clearScreenshot,refs[i]);
      const dir=path.dirname(store.resolve(refs[i+2]));
      check(dir===store.resolve(events.find(e=>e.stage==='dispatch').dir));
      const invocation=read(path.join(dir,'invocation.json'));
      const sha=invocation.artifacts.find(a=>a.file==='receipt.json')?.sha256;
      check(sha && (!invocation.context.run_id || invocation.context.run_id===runId));
      const id=String(auditGroup(form,events,read(refs[i+2],'document',sha),invocation,first,caseId));
      check(!rules.has(id)); rules.add(id);
      count('form → save → reopen → preview → prepare → readback → trigger → records → verify → disable → cleanup');
    }
  }
  if(completed.length) require('./tt-control').reconcile(completed,snapshot,completed[0].date);
  const shapes = Array.from(counts,([operations,count])=>({operations,count})).filter(s=>s.count>=2);
  check(shapes.length,'CAPABILITY_NO_REPEATED_CHAIN');
  let code_revision=null;
  try { code_revision=revision(code); } catch { /* Discovery also works before implementation. */ }
  return { id:rules.size>=2 ? definition.id : null, status:'candidate', code_revision, shapes,
    cases:cases.length, evidence_files:pins.size, evidence_revision:hashDefinition([...pins.values()]) };
}

function requireVerified(id, parentRunId) {
  const state=readState();
  check(id===definition.id && state?.id===id && state.status==='verified' && state.version===definition.version &&
    (!parentRunId || parentRunId===state.parent) && state.verification?.exit_code===0 && state.verification.passed>0 &&
    state.reviewer && state.reviewed_at && hashDefinition(state.verification.tests)===hashDefinition(tests) &&
    /^[a-f0-9]{64}$/.test(state.verification.log_sha256),'CAPABILITY_NOT_VERIFIED');
  check(state.code_revision===revision(code) && state.verification.tests_revision===revision(tests),'CAPABILITY_VERSION_CHANGED');
  const current=scan(state.parent);
  check(current.id===id && current.evidence_revision===state.evidence_revision,'CAPABILITY_EVIDENCE_CHANGED');
  return {...definition,...current,status:'verified', verification_file:store.rel(file)};
}

// Text only retrieves candidates. Never infer requested or excluded effects from prose.
function candidate(text) {
  const normalized=text.normalize('NFKC').toLowerCase().replace(/\s+/g,'');
  const contains=word=>normalized.includes(word);
  return contains(definition.id) || (['头条','巨量','字节','bytedance'].some(contains) &&
    ['管控','预警','data_control','data-control','datacontrol'].some(contains));
}

const named=value=>typeof value==='string' && value.trim().length>0 && value!=='unknown';
function assess(s) {
  const {objectTags,actionTags}=require('../knowledge/scope');
  if (s) s={...s,objects:objectTags(s.objects),actions:actionTags(s.actions),excluded_actions:actionTags(s.excluded_actions)};
  if (['module','media'].some(key=>named(s?.[key]) && s[key]!==coverage[key])) return {fit:'not-applicable',uncovered:['scope']};
  const missing=['id','module','media'].filter(key=>!named(s?.[key]));
  for (const key of ['business_line','objects','features','actions','excluded_actions','evidence_refs']) {
    if (!Array.isArray(s?.[key]) || !s[key].every(named) || (!s[key].length && !['features','excluded_actions'].includes(key))) missing.push(key);
  }
  if (s?.basis!=='explicit') missing.push('basis:explicit');
  if (missing.length) return {fit:'insufficient',uncovered:missing};

  const outside=[];
  if (!s.objects.includes('project')) outside.push('objects:project');
  if (s.business_line.length && !s.business_line.some(line=>coverage.business_line.includes(line))) outside.push('business_line');
  if (outside.length) return {fit:'not-applicable',uncovered:outside};

  const gaps=[];
  for (const key of ['business_line','objects','features','actions']) {
    for (const value of s[key]) if (!coverage[key].includes(value)) gaps.push(`${key}:${value}`);
  }
  if (!s.actions.some(action=>coverage.actions.includes(action)) || s.excluded_actions.some(action=>coverage.actions.includes(action))) {
    return {fit:'not-applicable',uncovered:[...gaps,'actions:filter required']};
  }
  for (const feature of coverage.features) if (!s.features.includes(feature)) missing.push(`features:${feature}`);
  for (const action of coverage.required_exclusions) if (!s.excluded_actions.includes(action)) missing.push(`excluded_actions:${action}`);
  return {fit:gaps.length?'partial':missing.length?'insufficient':'full',uncovered:[...gaps,...missing]};
}
function search(query) {
  const result={advisory_only:true,preferred:[],unavailable:[],scenarios:[]};
  if (typeof query==='string') {
    if (candidate(query)) result.unavailable.push({id:definition.id,status:'candidate',fit:'insufficient',
      reusable:definition.scope,reusable_steps:[],uncovered:['scenarios']});
    return result;
  }
  let verification;
  for (const s of Array.isArray(query?.scenarios)?query.scenarios:[]) {
    const {fit,uncovered}=assess(s);
    const match={scenario_id:named(s?.id)?s.id:null,id:definition.id,fit,status:fit,uncovered,
      reusable_steps:['full','partial'].includes(fit)?[...coverage.reusable_steps]:[]};
    if (fit==='full') {
      if (!verification) {
        try { verification=requireVerified(definition.id); }
        catch (error) {
          verification={...definition,status:'review-required',reason:/^CAPABILITY_[A-Z_]+$/.test(error.message)?error.message:'CAPABILITY_INVALID'};
        }
      }
      match.status=verification.status;
      const list=match.status==='verified'?result.preferred:result.unavailable;
      list.push({...structuredClone(verification),...match});
    } else if(fit!=='not-applicable') result.unavailable.push({scenario_id:match.scenario_id,id:definition.id,status:fit});
    result.scenarios.push(match);
  }
  return result;
}

function verify(options) {
  const runId=options['run-id'], result=scan(runId);
  check(result.id===definition.id && result.code_revision && result.code_revision===options.accept,'CAPABILITY_REVIEW_REQUIRED');
  check(/^[\p{L}\p{N}._-]{1,48}$/u.test(options.reviewer||''),'CAPABILITY_REVIEWER_REQUIRED');
  if (options.tests) check(hashDefinition(options.tests.split(',').sort())===hashDefinition([...tests].sort()),'CAPABILITY_TEST_SET_REQUIRED');
  const testRevision=revision(tests);
  const previous=readState();
  const run=spawnSync(process.execPath,['scripts/self-test.cjs',...tests],{cwd:ROOT,encoding:'utf8',windowsHide:true});
  const passed=Number(run.stdout?.match(/(?:^|\s)pass (\d+)\s/m)?.[1]);
  check(!run.error && run.status===0 && passed>=tests.length && /skipped 0/.test(run.stdout) && /todo 0/.test(run.stdout),'CAPABILITY_SELF_TEST_FAILED');
  check(hashDefinition(scan(runId))===hashDefinition(result) && revision(tests)===testRevision &&
    hashDefinition(previous)===hashDefinition(readState()),'CAPABILITY_CHANGED_DURING_VERIFY');
  save({...definition,...result,status:'verified',parent:runId, reviewer:options.reviewer, reviewed_at:new Date().toISOString(),
    verification:{exit_code:0,tests,tests_revision:testRevision,passed,log_sha256:sha256Bytes(Buffer.from(run.stdout))}});
  return requireVerified(result.id,runId);
}

function invalidate(reason) {
  check(['page','api','rules','isolation','cleanup','other'].includes(reason),'CAPABILITY_REASON_REQUIRED');
  save({id:definition.id,version:definition.version,status:'invalidated',reason,at:new Date().toISOString()});
  return {id:definition.id,status:'invalidated',reason};
}

module.exports={scan,search,requireVerified,invalidate};
if (require.main===module) {
  try {
    const {values,positionals} = require('node:util').parseArgs({allowPositionals:true,options:Object.fromEntries(
      ['run-id','query','tests','reviewer','accept','reason'].map(k=>[k,{type:'string'}]))});
    const commands = {scan:()=>scan(values['run-id']), search:()=>search(values.query||''),
      invalidate:()=>invalidate(values.reason), verify:()=>verify(values)};
    check(positionals.length===1 && Object.hasOwn(commands,positionals[0]),'CAPABILITY_COMMAND_REQUIRED');
    console.log(JSON.stringify(commands[positionals[0]](),null,2));
  } catch (error) {
    console.error(/^CAPABILITY_[A-Z_]+$/.test(error.message)?error.message:'CAPABILITY_INVALID');
    process.exitCode=1;
  }
}
