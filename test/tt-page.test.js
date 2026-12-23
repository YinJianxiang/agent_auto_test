'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { chromium } = require('playwright');
const { createPage, verifyConfig } = require('../tools/capabilities/tt-page');
const { sha256File } = require('../tools/common');
const round = {selected:['keep'],metric:'建议值',op:'<=',threshold:0.8};
const spec = {name:'local-test',id:9,bookId:'17',round};
const rule = {name:spec.name,id:9,effectiveBookIds:'17',channelPrefix:'CE',status:1,doType:1,
  doTypeDesc:'预警',dataType:'project',plineForm:'syhplay',finalActions:['keep'],
  conditionList:[{timeType:0,column:'pred_hi',compareType:'le',val1:0.8,reduceType:'total'}]};

test('rule verification requires one exact scoped warning, condition, selections and unit',()=>{
  verifyConfig(rule,spec);
  for (const changes of [{doType:2},{doTypeDesc:'其他'},{status:2},{effectiveBookIds:'17,18'},
    {finalActions:['observe']},{id:10},{channelPrefix:'other'},{conditionList:[]},
    {conditionList:[{...rule.conditionList[0],val1:80}]}]) {
    assert.throws(()=>verifyConfig({...rule,...changes},spec));
  }
});

async function local(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'tt-page-'));
  const url = 'https://test.invalid';
  const saved = process.env.MARKET_ADMIN_BASE_URL;
  t.mock.method(require('../tools/market-session'), 'projectConfig', () => ({MARKET_ADMIN_BASE_URL:url+'/market-admin/'}));
  process.env.MARKET_ADMIN_BASE_URL = url+'/market-admin/';
  t.after(()=>{
    if (saved===undefined) delete process.env.MARKET_ADMIN_BASE_URL;
    else process.env.MARKET_ADMIN_BASE_URL = saved;
    assert.equal(path.dirname(dir),path.resolve(os.tmpdir()));
    assert.match(path.basename(dir),/^tt-page-\w{6}$/);
    fs.rmSync(dir,{recursive:true,force:true});
  });
  const browser = await chromium.launch({headless:true});
  t.after(()=>browser.close());
  const page = await browser.newPage({serviceWorkers:'block'});
  page.setDefaultTimeout(2000);
  const attempted = [],events = [];
  await page.route('**/*',route=>{
    if (route.request().resourceType()==='document') return route.fulfill({contentType:'text/html; charset=utf-8',body:`
      <button onclick="document.querySelector('.el-drawer').hidden=false">新建规则管控</button>
      <section class="el-drawer" hidden><div class="el-form">
        <span onclick="document.querySelector('.el-select-dropdown').hidden=true">管控条件配置</span>
        <label class="el-radio-button is-active">项目</label>
        <div class="el-form-item"><span>媒体</span><input value="头条媒体"></div>
        <div class="el-form-item"><span>业务线</span><input value="客户端-免费短剧"></div>
        <div class="el-form-item"><span>建议动作</span><input onclick="document.querySelector('.el-select-dropdown').hidden=false"></div>
        <button onclick="document.querySelector('.el-drawer').hidden=true">取消</button>
      </div></section>
      <ul class="el-select-dropdown" hidden>${['关停','复核','观察','保持'].map(x=>`<li class="el-select-dropdown__item">${x}</li>`).join('')}</ul>`});
    attempted.push(route.request().url());
    return route.abort();
  });
  await page.goto(url+'/newdz/home#/newdz/admonitorbyte/rule');
  const ui = createPage({page,dir,audit:(stage,data)=>events.push({stage,data}),readRule:async()=>null});
  return {page,dir,ui,events,attempted};
}

test('headless drawer resets between checks, captures hashed evidence and denies unexpected submission',async t=>{
  const {page,ui,attempted} = await local(t);
  for (const key of ['one','two']) {
    const result = await ui.check({scenario:'entry',key});
    assert.equal(result.status,'PASS');
    assert.equal(result.examples[0].enabled.length,4);
    assert.equal(await page.locator('.el-drawer').isVisible(),false);
    const shot = result.screenshots[0];
    assert.equal(sha256File(shot.file),shot.sha256);
  }
  await page.evaluate(()=>document.querySelector('.el-form-item:last-of-type input').addEventListener('click',()=>fetch('/3221',{method:'POST'}).catch(()=>{})));
  await assert.rejects(ui.check({scenario:'entry',key:'three'}),/UNEXPECTED_MUTATION_DENIED/);
  assert.deepEqual(attempted,[]);
});

test('write, edit and cleanup require explicit isolation, scope and ownership before any action',async t=>{
  const {ui,events,attempted} = await local(t);
  const options = {...spec,key:'local',authorized:true,isolated:true,notificationsDisabled:true};
  for (const key of ['authorized','isolated','notificationsDisabled']) {
    await assert.rejects(ui.create({...options,[key]:false}),/RULE_AUTHORIZATION_REQUIRED/);
  }
  await assert.rejects(ui.create({...options,bookId:'0'}),/INVALID_RULE_SCOPE/);
  await assert.rejects(ui.create({...options,round:{...round,selected:['invalid']}}),/UNKNOWN_SUGGESTION/);
  await assert.rejects(ui.disable(options),/ENOENT/);
  assert.deepEqual(events,[]);
  assert.deepEqual(attempted,[]);
});
