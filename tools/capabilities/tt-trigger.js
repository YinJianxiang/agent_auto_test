'use strict';
// ByteDance DataControl, simulated HM project grouping only. The caller owns
// UI save/reopen checks, fixture ownership, final reconciliation and cleanup.
const fs = require('node:fs');
const path = require('node:path');
const { setTimeout: pause } = require('node:timers/promises');
const { performance } = require('node:perf_hooks');
const store = require('../output-store');
const { hashDefinition, sha256File } = require('../common');
const { measure } = require('../execution-performance');
const logTable = 'ad_data_control_log';
const dayTable = 'ad_advertiser_hm_project_day';
const ruleTable = 'ad_data_control_rule';
const date = () => new Date().toLocaleDateString('sv-SE', {timeZone:'Asia/Shanghai'});
const check = (ok, code) => { if (!ok) throw Error(`TT_TRIGGER_${code}`); };
const id = value => (typeof value === 'string' || Number.isSafeInteger(value)) && /^[1-9]\d*$/.test(value);
const seen = new WeakMap();

function request(context, ruleId) {
  check(id(ruleId) && +ruleId <= 2147483647, 'INVALID_RULE');
  for (const field of ['run_id','case_id','task_id','step_id','requirement_dir']) {
    check(typeof context?.[field] === 'string' && context[field].trim(), 'CONTEXT_REQUIRED');
  }
  const env = require('../data/config').load(store.ROOT).env;
  check(env.DATA_ENVIRONMENT === 'market-admin-test' && env.MARKET_JOB_BASE_URL, 'ENVIRONMENT_REQUIRED');
  const base = new URL(env.MARKET_JOB_BASE_URL);
  check(['https:', 'http:'].includes(base.protocol) && !base.username && !base.password && !base.search && !base.hash &&
    /^\/(market-job\/?)?$/.test(base.pathname), 'INVALID_JOB_ROOT');
  return {tool:'bytedance-control-trigger', context:structuredClone(context), timeout_ms:90000,
    args:['--ids', String(ruleId), '--base-url', base.origin + '/market-job']};
}

async function invoke(input, dry) {
  const result = await require('../tool-execution').executeTool(dry ? {...input,args:[...input.args,'--dry-run']} : input);
  check(result.status === 'SUCCEEDED' && !result.reconciliation_required, 'RECONCILE');
  const file = path.join(result.directory,'receipt.json');
  check(result.artifacts?.find(a => a.file === 'receipt.json')?.sha256 === sha256File(file), 'RECEIPT_CHANGED');
  const r = JSON.parse(fs.readFileSync(file, 'utf8'));
  check(r.operation === 'trigger_bytedance_data_control' && r.dry_run === dry && r.ok === true &&
    r.reconciliation_required === false && r.request_count === (dry ? 0 : 1) &&
    r.status === (dry ? 'dry-run' : 'submitted-not-verified') && r.rule_table === ruleTable &&
    r.method === 'GET' && r.handler === 'DataControlSchedule' && Array.isArray(r.rule_ids) &&
    r.rule_ids.length === 1 && r.rule_ids[0] === input.args[1] &&
    r.url === input.args[3] + '/api/doJob/DATACONTROL/com.dz.glory.job.schedule.DataControlSchedule%23process0:' + input.args[1] &&
    (dry || (r.http_status === 200 && r.response === 'OK')), 'RECEIPT_MISMATCH');
  return {directory:result.directory, status:r.status};
}

async function preview({context,ruleId}) {
  const input = request(context,ruleId);
  const result = await invoke(input,true);
  seen.set(result,hashDefinition(input));
  return result;
}

async function query(operationIds, table, columns, where) {
  const out = await require('../data/session').operate('mysql','query',{table,columns,where,limit:100},{purpose:'verify'});
  operationIds.push(out.operation_id);
  check(out.status === 'SUCCEEDED' && out.operation_id && out.result?.truncated === false &&
    Array.isArray(out.result.rows) && out.result.rows.length === out.result.rowCount, 'INCOMPLETE_QUERY');
  return out.result.rows;
}

function records(ruleId, operationIds) {
  return query(operationIds, logTable, ['rule_id','rule_name','project_id','account','do_type','agent_user_name','cdate'], {rule_id:ruleId});
}

function validateScope(s) {
  check(s.businessDate === date() && s.plineForm === 'syhplay' && s.channelPrefix === 'CE' &&
    typeof s.ruleName === 'string' && s.ruleName.trim() && id(s.account) &&
    (id(s.bookId) || (typeof s.bookId === 'string' && /^[\w-]+$/.test(s.bookId))), 'INVALID_SCOPE');
  for (const ids of [s.projectIds,s.expectedIds]) check(Array.isArray(ids) && ids.length && ids.every(id) &&
    new Set(ids.map(String)).size === ids.length,'INVALID_TARGETS');
  const projects = new Set(s.projectIds.map(String));
  check(s.expectedIds.every(k => projects.has(String(k))) && Array.isArray(s.ownedRows) && s.ownedRows.length &&
    s.ownedRows.every(r => id(r.id) && projects.has(String(r.project_id))) &&
    new Set(s.ownedRows.map(r => String(r.id))).size === s.ownedRows.length &&
    new Set(s.ownedRows.map(r => String(r.project_id))).size === projects.size, 'OWNERSHIP_MISMATCH');
}

async function isolated(s,ruleId,ops) {
  validateScope(s);
  for (const [table,key,value] of [['ad_tt_project','media_project_id',s.projectIds],
    ['ad_tt_uni_project','media_project_id',s.projectIds], ['ad_account','account',s.account],
    ['sys_user','name','-1'], ['ad_advertiser_hm_project_hour','project_id',s.projectIds],
    [logTable,'project_id',s.projectIds]]) {
    check(!(await query(ops,table,[key],{[key]:value})).length,'NOT_ISOLATED');
  }
  const previous = new Date(Date.parse(s.businessDate) - 86400000).toISOString().slice(0,10);
  const rows = await query(ops,dayTable,['id','project_id','cdate','channel_code','account','agent_user_name','agent_user_id'],
    {media:'2',pline_form:s.plineForm,book_id:s.bookId,cdate:[s.businessDate,previous]});
  const owned = new Map(s.ownedRows.map(r => [String(r.id), r]));
  for (const row of rows) {
    const match = owned.get(String(row.id));
    check(match && String(match.project_id) === String(row.project_id) && String(row.cdate).slice(0,10) === match.cdate &&
      String(row.account) === String(s.account) && row.agent_user_name === '-1' && row.agent_user_id === null &&
      row.channel_code?.startsWith(s.channelPrefix),'UNSAFE_SAMPLE');
    owned.delete(String(row.id));
  }
  check(!owned.size, 'MISSING_SAMPLE');
  const rules = await query(ops,ruleTable,['id','name','status','do_type','effective_book_ids','channel_prefix','pline_form','data_type'],{name:s.ruleName});
  const [rule] = rules;
  check(rules.length === 1 && String(rule.id) === ruleId && rule.name === s.ruleName && String(rule.status) === '1' &&
    String(rule.do_type) === '1' && rule.data_type === 'project' && rule.pline_form === s.plineForm &&
    rule.channel_prefix === s.channelPrefix && String(rule.effective_book_ids) === String(s.bookId), 'RULE_MISMATCH');
  check(!(await records(ruleId,ops)).length, 'PREEXISTING_LOG');
}

async function dispatch({context,ruleId,preview:proof,scope}) {
  const input = request(context,ruleId);
  check(seen.get(proof) === hashDefinition(input), 'PREVIEW_REQUIRED');
  const requirement = store.resolve(context.requirement_dir);
  const owner = store.owner(requirement);
  check(owner && store.resolve(owner.directory) === requirement, 'UNREGISTERED_REQUIREMENT');
  const dir = store.area(requirement,'analysis','tt-trigger');
  fs.mkdirSync(dir,{recursive:true});
  check(fs.realpathSync(dir) === dir, 'LINKED_OUTPUT');
  const intentFile = path.join(dir,`rule-${ruleId}.intent.json`);
  check(!fs.existsSync(intentFile),'ALREADY_DISPATCHED');
  const operationIds = [], s = structuredClone(scope);
  try {
    await isolated(s,String(ruleId),operationIds);
    check(s.businessDate === date() && hashDefinition(request(context,ruleId)) === hashDefinition(input),'SCOPE_CHANGED');
    fs.writeFileSync(intentFile,JSON.stringify({context:input.context,ruleId,scope:s,operationIds,at:new Date()}),
      {flag:'wx',mode:0o600,flush:true});
    const result = await measure('business.trigger', () => invoke(input,false));
    return {...result,intentFile,ruleId:String(ruleId),scope:s,operationIds};
  } catch (error) {
    throw Object.assign(error,{operationIds,intentFile,reconciliation_required:fs.existsSync(intentFile)});
  }
}

// Complete positive controls followed by another independent read after the
// stability window. This does not replace a longer business observation window.
async function observe({ticket,windowMs=4000,timeoutMs=300000}, clock={now:()=>performance.now(),sleep:pause}) {
  check(Number.isInteger(windowMs) && windowMs >= 4000 && Number.isInteger(timeoutMs) && timeoutMs > windowMs,'INVALID_WINDOW');
  check(ticket?.status === 'submitted-not-verified' && id(ticket.ruleId),'SUBMISSION_REQUIRED');
  const s = structuredClone(ticket.scope), operationIds = [];
  validateScope(s);
  const wanted = new Set(s.expectedIds.map(String));
  const end = clock.now()+timeoutMs;
  let completeAt, delay = 250;
  try {
    for (;;) {
      const rows = await records(ticket.ruleId,operationIds);
      const observed = new Set();
      for (const r of rows) {
        const project = String(r.project_id);
        check(wanted.has(project) && !observed.has(project) && String(r.rule_id) === ticket.ruleId &&
          r.rule_name === s.ruleName && String(r.account) === String(s.account) && String(r.do_type) === '1' &&
          r.agent_user_name === '-1' && String(r.cdate).slice(0,10) === s.businessDate, 'UNEXPECTED_RESULT');
        observed.add(project);
      }
      const now = clock.now();
      check(now <= end, 'OBSERVATION_TIMEOUT');
      if (observed.size === wanted.size) {
        completeAt ??= now;
        if (now - completeAt >= windowMs) return {rows,operationIds};
      } else check(completeAt === undefined,'RESULT_REGRESSED');
      check(now < end,'OBSERVATION_TIMEOUT');
      await clock.sleep(Math.min(end-now, completeAt === undefined ? delay : completeAt+windowMs-now));
      delay = Math.min(2000,delay*2);
    }
  } catch (error) { throw Object.assign(error,{operationIds,reconciliation_required:true}); }
}

module.exports = {preview,dispatch,observe};
