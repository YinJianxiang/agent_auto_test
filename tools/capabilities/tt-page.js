'use strict';

// The caller owns the current internal(browser) page, Run directory and data
// checks. No session, fixture, job dispatch or notification is created here.
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { projectUrls } = require('../market-session');
const { waitForCondition } = require('../ui-wait');
const { sha256Bytes } = require('../common');
const { measure } = require('../execution-performance');

const names = {close_auto:'关停', close_review:'复核', observe:'观察', keep:'保持'};
const ops = {'>=':'大于等于', '<=':'小于等于'};
const fields = ['时间范围','条件','指标','运算符','请输入'];
const free = '客户端-免费短剧';
const listHash = '#/newdz/admonitorbyte/rule';
const text = (parent, value) => parent.getByText(value,{exact:true});
const button = (parent, name) => parent.getByRole('button',{name,exact:true});
const strings = async loc => (await loc.allInnerTexts()).map(x=>x.trim());
const labels = selected => selected.map(k=>names[k]);
const same = (actual, expected) => assert.deepEqual([...actual].sort(), [...expected].sort());
const unique = values => assert.equal(new Set(values).size, values.length);
const safeKey = key => assert(typeof key==='string' && /^[a-zA-Z0-9_-]{1,100}$/.test(key),'INVALID_EVIDENCE_KEY');
const decimal = id => typeof id==='string' && /^[1-9]\d*$/.test(id);
const checked = round => {
  assert(round && Array.isArray(round.selected) && round.selected.every(k=>Object.hasOwn(names,k)), 'UNKNOWN_SUGGESTION');
  unique(round.selected);
  assert(['消耗','建议值'].includes(round.metric) && Object.hasOwn(ops,round.op) && Number.isFinite(round.threshold),'UNKNOWN_CONDITION');
  if (round.clearAfterSave) assert.equal(round.selected.length,0);
  return round.clearAfterSave ? ['close_auto','close_review'] : round.selected;
};

function verifyConfig(rule, {id,name,bookId,round}, actions = round.selected) {
  checked(round);
  assert.equal(String(rule.id),String(id));
  assert.equal(rule.ruleName ?? rule.name,name);
  assert.equal(Number(rule.status),1);
  assert.equal(Number(rule.doType),1);
  assert.equal(rule.doTypeDesc,'预警');
  assert.equal(rule.dataType,'project');
  assert.equal(rule.plineForm,'syhplay');
  assert.equal(rule.channelPrefix,'CE');
  assert.equal(rule.effectiveBookIds,bookId);
  assert.equal(rule.conditionList.length,1);
  const c = rule.conditionList[0];
  assert.equal(c.column,round.metric==='消耗'?'consume':'pred_hi');
  assert.equal(c.compareType,round.op==='>='?'ge':'le');
  assert(String(c.val1 ?? '').trim() && Number(c.val1)===round.threshold);
  assert(['0',0].includes(c.timeType));
  assert.equal(c.reduceType,'total');
  same(rule.finalActions ?? [],actions);
}

function createPage({page:p, dir, audit, readRule}) {
  assert(p && typeof audit==='function' && path.isAbsolute(dir),'PAGE_CONTEXT_REQUIRED');
  const origin = new URL(projectUrls().admin).origin;
  function checkOrigin() {
    const url = new URL(p.url());
    assert(url.origin===origin && url.pathname.startsWith('/newdz/'),'MARKET_ORIGIN_MISMATCH');
    return url;
  }
  const drawer = p.locator('.el-drawer:visible').last();
  const form = drawer.locator('.el-form:visible').filter({hasText:'管控条件配置'}).last();
  const field = k => form.locator('.el-form-item').filter({has:text(p,k)}).last();
  const input = k => form.locator('.condition-item').getByPlaceholder(k,{exact:true});
  const tags = () => strings(field('建议动作').locator('.el-tag'));
  const values = () => Promise.all(fields.map(k=>input(k).inputValue()));
  const menu = p.locator('.el-select-dropdown:visible');
  const heading = text(form,'管控条件配置');
  const hidden = () => menu.first().waitFor({state:'hidden'});
  const hide = async () => { await heading.click(); await hidden(); };
  const clearPair = async () => {
    const close = field('建议动作').locator('.el-tag__close');
    for (let i=0;i<2;i++) await close.first().click();
    await waitForCondition(async () => !(await tags()).length);
  };
  async function options(control) {
    await control.click();
    const items = menu.locator('li.el-select-dropdown__item:visible:not(.is-disabled):not([aria-disabled="true"])');
    await items.first().waitFor();
    const list = await strings(items);
    assert(list.length && list.every(Boolean));
    return list;
  }
  async function select(control, value) {
    await text(menu,value).click();
    await hidden();
    assert.equal(await control.inputValue(),value);
  }
  async function pick(control,value) {
    if (await control.inputValue()===value) return;
    assert((await options(control)).includes(value),`OPTION_UNAVAILABLE: ${value}`);
    await select(control,value);
  }
  async function scope(dim,business) {
    const radio = form.locator('label.el-radio-button').filter({has:text(p,dim)});
    await radio.click();
    await form.locator('label.el-radio-button.is-active').filter({has:text(p,dim)}).waitFor();
    await pick(field('业务线').locator('input').first(),business);
    assert.equal(await field('媒体').locator('input').first().inputValue(),'头条媒体');
  }
  async function list() {
    if (checkOrigin().hash!==listHash) {
      await p.locator('.el-loading-mask:visible').first().waitFor({state:'hidden'});
      await text(p,'广告管控').click();
      await p.waitForURL(u=>u.origin===origin && u.hash===listHash);
    }
    await text(p,'新建规则管控').waitFor();
    assert.equal(checkOrigin().hash,listHash);
  }
  async function open() {
    await list();
    assert(!await drawer.isVisible(),'UNEXPECTED_OPEN_DRAWER');
    await text(p,'新建规则管控').click();
    await form.waitFor();
    await scope('项目',free);
  }
  async function cancel() {
    if (!await form.isVisible()) return;
    if (await menu.first().isVisible()) await hide();
    await button(drawer,'取消').click();
    await drawer.waitFor({state:'hidden'});
  }

  // One exclusive lease per UI operation. Any unexpected submit, status
  // change, deletion or job request is denied, including a repeated click.
  const mutations = /\/(?:322[1-4]|doJob)(?:[/?]|$)/;
  let busy = false, permit, denied;
  async function guard(route) {
    const url = new URL(route.request().url());
    if (!permit || url.origin!==origin || !url.pathname.endsWith('/'+permit) || checkOrigin().hash!==listHash) {
      denied = true;
      return route.abort();
    }
    permit = null;
    return route.fallback();
  }
  async function run(key, work) {
    safeKey(key);
    if (busy) throw Error('PAGE_BUSY');
    checkOrigin();
    fs.mkdirSync(dir,{recursive:true});
    busy = true;
    denied = false;
    const screenshots = [];
    async function shot(label, target=p) {
      const file = path.join(dir,`${key}-${label}.png`);
      const bytes = await measure('evidence.persist',()=>target.screenshot({animations:'disabled',timeout:10000,
        mask:[p.locator('.el-table:visible'),p.locator('.avatar-container:visible')]}));
      fs.writeFileSync(file,bytes,{flag:'wx'});
      const evidence = {file,sha256:sha256Bytes(bytes)};
      screenshots.push(evidence);
      await audit('screenshot',{key,...evidence});
    }
    try {
      await p.route(mutations,guard);
      const result = await measure('ui.action',()=>work(shot));
      assert(!denied,'UNEXPECTED_MUTATION_DENIED');
      return {...result,screenshots};
    } catch (error) {
      await shot('error').catch(()=>{});
      throw error;
    } finally {
      permit = null;
      try { await p.unroute(mutations,guard); } finally { busy = false; }
    }
  }

  async function configure(round, shot, clearNow) {
    const selected = checked(round);
    const action = field('建议动作');
    await action.waitFor();
    assert.deepEqual(await tags(),[]);
    if (selected.length) {
      await action.locator('input').first().click();
      for (const label of labels(selected)) await text(menu,label).click();
      await hide();
    }
    same(await tags(),labels(selected));
    if (round.clearAfterSave && clearNow) {
      await shot('before-clear',action);
      await clearPair();
    }
    const expected = labels(clearNow ? round.selected : selected);
    same(await tags(),expected);
    await shot('action',action);
    const wanted = ['当天','累计',round.metric,ops[round.op]];
    for (const [i,v] of wanted.entries()) await pick(input(fields[i]),v);
    await input('请输入').fill(String(round.threshold));
    await input('请输入').blur();
    await heading.click();
    const state = await values();
    assert.deepEqual(state.slice(0,4),wanted);
    assert(state[4].trim() && Number(state[4])===round.threshold);
    same(await tags(),expected);
    await shot('condition',form.locator('.condition-item').first());
    return {values:state,tags:await tags()};
  }

  async function inspect(scenario,round,shot) {
    const action = field('建议动作'), examples = [];
    if (scenario==='filter') {
      examples.push(await configure(round,shot,true));
    } else if (scenario==='entry') {
      const control = action.locator('input').first();
      assert.equal(await control.inputValue(),'');
      assert.deepEqual(await tags(),[]);
      assert.equal(await action.evaluate(el=>el.classList.contains('is-required') || !!el.querySelector('[required],[aria-required=true]')),false);
      const enabled = await options(control), all = await strings(menu.locator('li.el-select-dropdown__item:visible'));
      await shot('options');
      for (const list of [enabled,all]) same(list,Object.values(names));
      examples.push({initial:'',tags:[],required:false,enabled,all});
    } else if (scenario==='business' || scenario==='dimensions') {
      const dimensions = scenario==='business' ? ['项目'] : (await strings(field('维度').locator('label.el-radio-button:visible:not(.is-disabled)'))).filter(v=>v!=='项目');
      if (scenario==='dimensions') for (const dim of ['广告','渠道','负责人']) assert(dimensions.includes(dim),dim);
      const business = scenario==='business' ? '客户端-付费短剧' : free;
      for (const dim of dimensions) {
        await scope(dim,business);
        await pick(input('时间范围'),'当天');
        await pick(input('条件'),'累计');
        const metrics = await options(input('指标'));
        await shot('dimension-'+examples.length);
        assert(metrics.includes('消耗') && !metrics.includes('建议值') && !await action.isVisible());
        examples.push({dim,business,metrics,available:false});
        await hide();
      }
    } else if (scenario==='time' || scenario==='reset') {
      const times = await options(input('时间范围'));
      await hide();
      unique(times);
      assert(times.includes('当天') && times.includes('昨日'));
      if (scenario==='time') {
        assert(times.length>=13,'TIME_RANGE_COVERAGE_INCOMPLETE');
        for (const time of ['当天',...times.filter(t=>t!=='当天')]) {
          await pick(input('时间范围'),time);
          const modes = await options(input('条件'));
          unique(modes);
          await hide();
          for (const cond of modes) {
            await pick(input('条件'),cond);
            const metrics = await options(input('指标'));
            assert.equal(await input('时间范围').inputValue(),time);
            await shot('combination-'+examples.length);
            const selectable = metrics.includes('建议值');
            if (selectable) { assert.equal(time,'当天'); await select(input('指标'),'建议值'); }
            else await hide();
            examples.push({time,cond,metrics,selectable});
          }
        }
        assert(examples.length>=20,'CONDITION_COVERAGE_INCOMPLETE');
        assert(examples.some(x=>x.time==='当天' && x.cond==='累计' && x.selectable));
      } else {
        const before = await configure({selected:[],metric:'建议值',op:'>=',threshold:0.8},shot,true);
        const target = '昨日';
        await pick(input('时间范围'),target);
        const after = await values();
        await shot('after');
        assert.equal(after[0],target);
        assert.deepEqual(after.slice(2),['','','']);
        await pick(input('条件'),'累计');
        await pick(input('指标'),'消耗');
        const reselected = await values();
        assert.equal(reselected[4],'');
        await shot('reselected');
        await pick(input('运算符'),'大于等于');
        await input('请输入').fill('1');
        const reconfigured = await values();
        assert.deepEqual(reconfigured,[target,'累计','消耗','大于等于','1']);
        await shot('reconfigured');
        examples.push({before:before.values,after,reselected,reconfigured});
      }
    } else throw Error('UNKNOWN_SCENARIO');
    return {scenario,examples};
  }
  function check({scenario,round,key}) {
    return run(key,async shot=>{
      await open();
      try {
        const result = await inspect(scenario,round,shot);
        await audit('form-checked',{key,...result});
        return {...result,status:'PASS'};
      } finally { await cancel(); }
    });
  }

  function response(endpoint) {
    return p.waitForResponse(r=>{
      const url = new URL(r.url());
      return url.origin===origin && url.pathname.endsWith('/'+endpoint);
    },{timeout:15000}).catch(()=>null);
  }
  async function lookupRow(name) {
    await list();
    await p.getByPlaceholder('请输入广告规则名称').fill(name);
    const [r] = await Promise.all([response('3220'),button(p,'搜索').click()]);
    assert(r?.ok(),'RULE_SEARCH_FAILED');
    const hits = (await r.json()).data.filter(s=>(s.ruleName ?? s.name)===name);
    assert.equal(hits.length,1,'RULE_NOT_UNIQUE');
    const row = p.locator('tr.el-table__row:visible').filter({hasText:name});
    await row.first().waitFor();
    return {rule:hits[0],row};
  }
  async function submit(endpoint) {
    assert(!denied && checkOrigin().hash===listHash,'UNSAFE_RULE_PAGE');
    permit = endpoint;
    const result = response(endpoint);
    try {
      await button(drawer,'确认').click();
      const box = p.locator('.el-message-box:visible');
      const first = await Promise.race([result,box.waitFor({timeout:15000}).then(()=>true,()=>false)]);
      if (first===true) {
        assert((await box.innerText()).includes('提交'));
        await button(box,'确定').click();
      }
      const r = await result;
      assert(!permit && r?.ok(),'RULE_SUBMIT_RECONCILE');
      const {code} = await r.json();
      await audit('save-response',{endpoint,code});
      assert.equal(code,200);
    } finally { permit = null; }
  }
  async function warningOnly() {
    assert.deepEqual(await strings(field('执行动作').locator('label.is-checked')),['预警']);
    assert.equal(await form.locator('.el-form-item__error:visible').count(),0);
    assert.equal(await form.locator('.el-form-item:visible').filter({hasText:/接收人|通知人|通知群|收件人/}).count(),0,'NOTIFICATION_CONTROL_PRESENT');
  }
  async function prepare(spec,shot) {
    await open();
    await form.getByPlaceholder('请输入规则名称').fill(spec.name);
    async function set(k,v) {
      await field(k).locator('input:visible:not([type=radio])').first().click();
      await text(p.locator('.el-popper:visible'),v).click();
      await hide();
    }
    for (const k of ['细分媒体','投放方式','负责人','主体','平台','项目创建时间','生效范围']) await set(k,'不限');
    await set('渠道前缀','CE');
    await text(field('项目状态'),'开启').click();
    await configure(spec.round,shot,false);
    await text(form,'预警').click();
    await text(form,'固定时间').click();
    await set('执行周期','03:00');
    const book = form.locator('.book-section');
    await book.locator('input').first().fill(spec.bookId);
    const exactId = new RegExp(`(?:^|\\D)${spec.bookId}(?:\\D|$)`);
    await menu.locator('li').filter({hasText:exactId}).click();
    await hide();
    await button(book,'添加').click();
    await book.getByText(exactId).first().waitFor();
    assert.match(await book.innerText(),exactId);
    await warningOnly();
    await shot('input',drawer);
  }
  async function reopen(spec,shot,clear) {
    const {id,name,round} = spec;
    const {rule,row} = await lookupRow(name);
    const selected = clear ? checked(round) : round.selected;
    verifyConfig(rule,spec,selected);
    await audit('config',{id,condition:rule.conditionList[0],actions:selected,action:rule.doTypeDesc,status:rule.status});
    await text(row,'编辑').first().click();
    await form.waitFor();
    await waitForCondition(async()=>await form.getByPlaceholder('请输入规则名称').inputValue()===name &&
      Boolean((await input('请输入').inputValue()).trim()) && (await tags()).length===selected.length,
      {timeout:10000,message:'RULE_ECHO_NOT_READY'});
    const echo = {id,values:await values(),tags:await tags()};
    assert.deepEqual(echo.values.slice(0,4),['当天','累计',round.metric,ops[round.op]]);
    assert.equal(Number(echo.values[4]),round.threshold);
    same(echo.tags,labels(selected));
    await shot(clear?'edit-before':'reopen',drawer);
    if (clear) {
      await audit('edit-before',echo);
      await clearPair();
      await warningOnly();
      await audit('edit-intent',{id,name});
      await submit('3222');
      await drawer.waitFor({state:'hidden'});
      return;
    }
    if (round.clearAfterSave) await audit('edit-after',echo);
    await audit('reopened',echo);
    await cancel();
    return {...echo,name,rule};
  }
  async function create(spec) {
    const {authorized,isolated,notificationsDisabled,key,name,bookId,round} = spec;
    assert(authorized===true && isolated===true && notificationsDisabled===true,'RULE_AUTHORIZATION_REQUIRED');
    assert(typeof readRule==='function' && decimal(bookId) && /^[A-Za-z0-9_-]{4,100}$/.test(name),'INVALID_RULE_SCOPE');
    checked(round);
    return run(key, async shot=>{
      assert.equal(await readRule(name),null,'DUPLICATE_RULE');
      await prepare(spec,shot);
      assert.equal(await readRule(name),null,'DUPLICATE_RULE');
      const intent = {key,name,bookId};
      fs.writeFileSync(path.join(dir,key+'.intent.json'),JSON.stringify(intent),{flag:'wx',flush:true});
      await audit('confirm-intent',intent);
      let saved;
      try { await submit('3221'); }
      finally {
        saved = await readRule(name);
        if (saved && saved.name===name && decimal(String(saved.id)) && String(saved.effective_book_ids)===bookId) {
          const ownership = {...intent,id:saved.id};
          fs.writeFileSync(path.join(dir,key+'.owned.json'),JSON.stringify(ownership),{flag:'wx',flush:true});
          await audit('saved',ownership);
        }
      }
      assert(saved && saved.name===name && decimal(String(saved.id)) && Number(saved.do_type)===1 && Number(saved.status)===1 &&
        saved.data_type==='project' && saved.pline_form==='syhplay' && String(saved.effective_book_ids)===bookId && saved.channel_prefix==='CE','RULE_READBACK_MISMATCH');
      await drawer.waitFor({state:'hidden'});
      const savedSpec = {...spec,id:saved.id};
      if (round.clearAfterSave) await reopen(savedSpec,shot,true);
      return reopen(savedSpec,shot,false);
    });
  }
  async function disable({key,id,name}) {
    safeKey(key);
    const owned = JSON.parse(fs.readFileSync(path.join(dir,key+'.owned.json'),'utf8'));
    assert(owned.key===key && owned.name===name && String(owned.id)===String(id) && decimal(String(id)),'RULE_NOT_OWNED');
    return run(key+'-disable',async ()=>{
      const current = await readRule(name);
      assert(current?.name===name && String(current.id)===String(id) && String(current.effective_book_ids)===owned.bookId,'RULE_IDENTITY_CHANGED');
      await cancel();
      const {rule,row} = await lookupRow(name);
      assert.equal(String(rule.id),String(id));
      assert.equal(Number(rule.status),Number(current.status));
      if (Number(rule.status)===1) {
        fs.writeFileSync(path.join(dir,key+'.disable-intent.json'),JSON.stringify(owned),{flag:'wx',flush:true});
        await audit('disable-intent',{id,name});
        permit = '3223';
        const [r] = await Promise.all([response(permit),row.locator('.el-switch.is-checked:visible').first().click()]);
        assert(!permit && r?.ok() && (await r.json()).code===200,'DISABLE_RECONCILE');
      }
      const after = await readRule(name);
      assert(after?.name===name && String(after.id)===String(id) && Number(after.status)===2,'DISABLE_READBACK_FAILED');
      await audit('disabled',{id,name});
      return {id,name,status:2};
    });
  }
  async function chooseBaseline(select) {
    return (await run('baseline',async()=>{
      await open();
      try {
        const control=form.locator('.book-section input').first();
        const value=await select(async id=>{
          assert(decimal(id));
          const [res]=await Promise.all([response('1097'),control.fill(id)]);
          assert(res?.ok(),'BOOK_QUERY_FAILED');
          const body=await res.json();
          assert(body.code===200 && Array.isArray(body.data),'BOOK_QUERY_CONTRACT');
          if(!body.data.length) return false;
          const match=menu.locator('li').filter({hasText:new RegExp(`(?:^|\\D)${id}(?:\\D|$)`)});
          return match.first().waitFor({timeout:2000}).then(async()=>await match.count()===1,()=>false);
        });
        return {value};
      } finally {await cancel();}
    })).value;
  }
  return {check,create,disable,chooseBaseline,lookup:async name=>(await lookupRow(name)).rule};
}

module.exports = {createPage,verifyConfig};
