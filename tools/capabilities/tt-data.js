'use strict';

// Project selection only. No media account creation, rule mutation or trigger.
const fs = require('node:fs');
const path = require('node:path');
const { randomInt, randomUUID } = require('node:crypto');
const { ROOT, hashDefinition } = require('../common');
const { operate } = require('../data/session');
const config = require('../data/config');
const { atomicWrite } = require('../atomic-write');

const table = 'ad_advertiser_hm_project_day';
const rules = 'ad_data_control_rule';
const log = 'ad_data_control_log';
const grouping = {media:'2', pline_form:'syhplay'};
const sourceFilter = {...grouping, project_status:'启用中', release_ver:2, delivery_mode:'自动投放'};
const allowedActions = ['close_auto','close_review','observe','keep'];
const today = () => new Date().toLocaleDateString('sv-SE',{timeZone:'Asia/Shanghai'});
const prior = (date, days) => new Date(Date.parse(date) - days * 86400000).toISOString().slice(0,10);
const digits = length => Array.from({length}, () => randomInt(10)).join('');
const positive = id => (typeof id === 'string' || Number.isSafeInteger(id)) && /^[1-9]\d{0,19}$/.test(id);
function check(ok, code) { if (!ok) throw Error('TT_' + code); }
function binding() {
  const {env} = config.load(ROOT);
  const node = config.targets('mysql',env).nodes?.[0];
  check(node && env.DATA_ENVIRONMENT === 'market-admin-test', 'TARGET_REQUIRED');
  return hashDefinition([node.host,node.port,node.database,node.user]);
}

async function createTTData(options, {call=operate, target=binding, day=today, selectable=async()=>true}={}) {
  const {date,runId,dir,mode} = options;
  check(mode === 'filter-only-no-media-account' && Object.keys(options).every(k => ['date','runId','dir','mode'].includes(k)), 'FILTER_ONLY_REQUIRED');
  check(typeof runId === 'string' && runId.trim() && typeof dir === 'string' && dir.trim(), 'RUN_REQUIRED');
  const current = () => check(date === day(), 'BUSINESS_DAY_CHANGED');
  current();
  const db = target(), yesterday = prior(date,1);
  const folder = path.join(dir,'tt-data');
  fs.mkdirSync(folder,{recursive:true});
  const audit = path.join(folder,'operations.jsonl');
  const append = event => fs.appendFileSync(audit,JSON.stringify({at:new Date(),runId,...event})+'\n',{mode:0o600});
  const operation = async (action,input,purpose,dryRun=false) => {
    check(target() === db,'TARGET_CHANGED');
    const result = await call('mysql',action,input,{purpose,dryRun});
    append({action,table:input.table,purpose,dryRun,operation_id:result.operation_id,status:result.status,transaction:result.transaction});
    check(result.operation_id && result.status === 'SUCCEEDED' && !result.audit_error &&
      (action === 'query' || dryRun || result.transaction === 'COMMITTED'), 'DATA_OPERATION_NOT_VERIFIED');
    return result;
  };
  async function query(table,columns,where) {
    const {result} = await operation('query',{table,columns,where,limit:100},'verify');
    check(result?.truncated === false && result.rows?.length === result.rowCount,'QUERY_INCOMPLETE');
    return result.rows;
  }
  async function absent(table,field,where) {
    check(!(await query(table,[field],where)).length, 'ISOLATION_CONFLICT_'+table);
  }
  async function records(ruleId) {
    check(positive(ruleId),'INVALID_RULE_ID');
    return query(log,['rule_id','rule_name','project_id','account','do_type','agent_user_name','cdate'],{rule_id:ruleId});
  }

  // The account column below is only an unassigned grouping key for this
  // expressly account-free test mode. A collision with a real account is fatal.
  const account = '89' + digits(14), channel_code = 'CE' + digits(9);
  const verifyNoRecipient = async () => {
    await absent('sys_user','id',{name:'-1'});
    await absent('ad_account','id',{account});
  };
  await verifyNoRecipient();
  await absent(table,'id',{account});
  await absent(table,'id',{channel_code});
  const dates = Array.from({length:29},(_,i) => prior(date,i+2));
  const fields = [...Object.keys(sourceFilter),'book_id','app_name','media_free'];
  let baseline;
  const examined=new Set();
  const scope = {...grouping,cdate:[date,yesterday]};
  for (let offset=0;offset<1000 && !baseline;offset+=100) {
    const {result} = await operation('query',{table,columns:['id','project_id','project_name','cdate',...fields],
      where:{...sourceFilter,cdate:dates},orderBy:[{column:'cdate',direction:'DESC'},{column:'id',direction:'DESC'}],limit:100,offset},'verify');
  // This is a candidate sample, not an exhaustive absence or result check.
  const candidates = result.rows.filter(r => positive(r.id) && positive(r.book_id) && positive(r.project_id) &&
    r.project_name && !/^(sim|test|mock)|测试/i.test(r.project_name) && dates.includes(r.cdate) &&
    r.app_name && r.media_free != null && Object.entries(sourceFilter).every(([k,v]) => String(r[k])===String(v)));
    if (candidates.length) {
      const {result:occupied}=await operation('query',{table,columns:['book_id'],groupBy:['book_id'],limit:100,
        where:{...scope,book_id:[...new Set(candidates.map(c=>c.book_id))]}},'verify');
      check(occupied.truncated===false,'QUERY_INCOMPLETE');
      const used=new Set(occupied.rows.map(r=>String(r.book_id)));
      for(const c of candidates) {
        const candidate=String(c.book_id);
        if(used.has(candidate)||examined.has(candidate)) continue;
        check(examined.size<40,'NO_SELECTABLE_BOOK');
        examined.add(candidate);
        if(await selectable(candidate)) {baseline=c;break;}
      }
    }
    if(!result.truncated) break;
  }
  check(baseline,'NO_ISOLATED_BOOK');
  const book_id = String(baseline.book_id);
  const base = Object.fromEntries(fields.map(k => [k,baseline[k]]));
  const context = {account,channel_code,book_id};
  const assertEmpty = () => absent(table,'id',{...scope,book_id});
  const token = randomUUID().slice(0,8);
  append({mode,target:db,baseline_id:baseline.id,baseline_date:baseline.cdate,...context});
  const plans = new Map();
  const issued = new Set();
  async function checkProjects(ids) {
    for (const name of ['ad_tt_project','ad_tt_uni_project',table,'ad_advertiser_hm_project_hour',log]) {
      const column = name.startsWith('ad_tt_') ? 'media_project_id' : 'project_id';
      await absent(name,column,{[column]:ids});
    }
  }

  async function preview(round) {
    current();
    const {key,name,inputs,expected} = round;
    check(typeof key === 'string' && /^[a-zA-Z0-9_-]{1,64}$/.test(key) && typeof name === 'string' && !!name.trim(), 'ROUND_INVALID');
    check(!plans.has(key),'ROUND_ALREADY_PLANNED');
    check(Array.isArray(inputs) && inputs.length && inputs.length <= 25 && Array.isArray(expected),'INPUTS_REQUIRED');
    const rows = [], byAlias = {};
    for (const v of inputs) {
      check(/^[A-Z]$/.test(v.alias) && !Object.hasOwn(byAlias,v.alias) &&
        (v.final_action === null || allowedActions.includes(v.final_action)) &&
        (v.pred_hi === null || Number.isFinite(v.pred_hi)) &&
        (v.yesterday === undefined || allowedActions.includes(v.yesterday)),'INVALID_SAMPLE');
      const project_id = '89' + digits(17);
      check(!issued.has(project_id),'DUPLICATE_PROJECT');
      issued.add(project_id);
      byAlias[v.alias] = project_id;
      const consume = v.consume ?? 1;
      check(Number.isFinite(consume) && consume > 0,'INVALID_CONSUME');
      const row = {...base,...context,project_id,project_name:`SIM-${token}-${key}-${v.alias}`,agent_user_name:'-1',agent_user_id:null,
        os_type:'1',conversion_type:'激活',deep_conversion_type:'次留',cdate:date,project_create_time:yesterday+' 10:00:00',
        consume,real_consume:consume,final_action:v.final_action,pred_hi:v.pred_hi};
      rows.push(row);
      if (v.yesterday !== undefined) rows.push({...row,cdate:yesterday,final_action:v.yesterday});
    }
    check(new Set(expected).size === expected.length && expected.every(alias=>Object.hasOwn(byAlias,alias)),'INVALID_EXPECTATION');
    const ids = Object.values(byAlias);
    await assertEmpty();
    await absent(rules,'id',{name});
    await checkProjects(ids);
    const plan = {...context,key,name,rows,ids,byAlias,expectedIds:expected.map(alias=>byAlias[alias])};
    const preview = await operation('insert',{table,rows,expected:rows.length},'prepare',true);
    const file = path.join(folder,key+'.json');
    const manifest = {runId,target:db,mode,table,...plan,baseline_id:baseline.id,preview:preview.operation_id,status:'PREVIEW'};
    fs.writeFileSync(file,JSON.stringify(manifest,null,2),{flag:'wx',mode:0o600,flush:true});
    plans.set(key,{manifest,file,revision:hashDefinition(round)});
    return structuredClone(plan);
  }

  let active = false;
  async function withRound(round, work) {
    const entry = plans.get(round.key);
    check(!active && entry?.manifest.status === 'PREVIEW' && entry.revision === hashDefinition(round),'PREVIEW_REQUIRED');
    active = true;
    const {manifest:m,file} = entry;
    const save = status => { m.status = status; atomicWrite(file,JSON.stringify(m,null,2)); };
    try {
      current();
      await verifyNoRecipient();
      await checkProjects(m.ids);
      const rule = await query(rules,['id'],{name:m.name,status:'1',do_type:'1',data_type:'project',pline_form:grouping.pline_form,
        channel_prefix:'CE',effective_book_ids:book_id});
      check(rule.length===1 && positive(rule[0].id),'RULE_NOT_ISOLATED');
      m.ruleId = String(rule[0].id);
      check(!(await records(m.ruleId)).length,'EXISTING_RESULT');
      await assertEmpty();
      current();
      save('INSERT_INTENT');
      const inserted = await operation('insert',{table,rows:m.rows,expected:m.rows.length},'prepare');
      m.insert = inserted.operation_id;
      const step = inserted.result?.steps?.[0];
      check(step?.verified && step.primaryKey?.length===1 && step.primaryKey[0]==='id' && step.identifiers?.length===m.rows.length &&
        step.identifiers.every(k=>positive(k.id)) && new Set(step.identifiers.map(k=>String(k.id))).size===m.rows.length, 'UNVERIFIED_OWNERSHIP');
      m.owned = m.rows.map(({project_id,project_name,cdate},i)=>({id:step.identifiers[i].id,project_id,project_name,cdate,...context}));
      save('ACTIVE');
      try {
        const dbRows = await query(table,['id',...Object.keys(m.rows[0])],{...scope,book_id});
        check(dbRows.length===m.rows.length && m.rows.every((row,i)=> {
          const actual = dbRows.find(r=>String(r.id)===String(m.owned[i].id));
          return actual && Object.entries(row).every(([k,v])=>v===null ? actual[k]===null : actual[k]!=null &&
            (typeof v==='number' ? String(actual[k]).trim()!=='' && Number(actual[k])===v : String(actual[k])===v));
        }), 'READBACK_MISMATCH');
        save('VERIFIED');
        current();
        return await work(structuredClone({...context,rows:m.rows,ids:m.ids,byAlias:m.byAlias,expectedIds:m.expectedIds,
          ruleId:m.ruleId,ownedRows:m.owned.map(({id,project_id,cdate})=>({id,project_id,cdate}))}));
      } finally {
        const steps = [...m.owned].reverse().map(where=>({op:'delete',table,where,expected:1}));
        save('CLEANING');
        await operation('batch',{steps},'cleanup',true);
        const removed = await operation('batch',{steps},'cleanup');
        m.cleanup = removed.operation_id;
        check(removed.result?.steps?.length===steps.length && removed.result.steps.every(s=>s.verified && s.affectedRows===1),'CLEANUP_UNVERIFIED');
        await absent(table,'id',{id:m.owned.map(r=>r.id)});
        await assertEmpty();
        save('CLEANED');
      }
    } catch (error) {
      if (!['PREVIEW','CLEANED'].includes(m.status)) { m.failure_stage = m.status; save('RECONCILE'); }
      throw error;
    } finally { active = false; }
  }
  return {...context,query,records,assertEmpty,preview,withRound};
}

module.exports = {createTTData};
