'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { authenticate, configureMarket, marketUrls } = require('../tools/market-session');
const { environmentConfig, performGotoSystem, performAction } = require('../tools/playwright-runner');

test('headless market bootstrap cannot overwrite a menu click', async t => {
  const browser=await require('playwright').chromium.launch({headless:true});
  t.after(()=>browser.close());
  const environment=configureMarket({market_admin_from_env:true},'https://qa.example/market-admin');
  const page=await browser.newPage();
  await page.route('**/*',route=>route.fulfill({contentType:'text/html',body:
    '<button onclick="window.visits.push(location.hash); location.hash=\'/tasks\'">菜单</button>'}));
  await page.goto(environment.systems.dasheng.baseURL+'#/newdz/home');
  await page.evaluate(()=>{
    window.visits=[];
    setTimeout(()=>{location.hash='/dashboard';},400);
  });
  await performAction(page,{action:'click',phase:'navigation',selector:'button',timeout:5000},{environment});
  assert.deepEqual(await page.evaluate(()=>window.visits),['#/dashboard']);
  assert.equal(new URL(page.url()).hash,'#/tasks');
});

test('market menu waits through the bootstrap redirect and clicks exactly once', async () => {
  const environment=configureMarket({market_admin_from_env:true},'https://qa.example/market-admin');
  const home=environment.systems.dasheng.baseURL;
  const clicks=[];
  let route=home+'#/newdz/home', visible=true;
  const page={url:()=>route,locator:()=>({isVisible:async()=>visible,click:async()=>clicks.push(route)})};
  const action={action:'click',selector:'.menu',phase:'navigation',timeout:1800};
  const timer=setTimeout(()=>{route=home+'#/dashboard'},100);
  try { await performAction(page,action,{environment}); } finally { clearTimeout(timer); }
  assert.deepEqual(clicks,[home+'#/dashboard']);
  route=home+'#/';
  await assert.rejects(performAction(page,{...action,timeout:80},{environment}),/MARKET_MENU_NOT_READY/);
  route=home;
  visible=false;
  const redirect=setTimeout(()=>{route=home+'#/dashboard'},10);
  try {
    await assert.rejects(performAction(page,{...action,timeout:250},{environment}),/MARKET_MENU_NOT_READY/);
  } finally { clearTimeout(redirect); }
  assert.equal(clicks.length,1);
  await performAction(page,{...action,phase:'business'},{environment});
  assert.equal(clicks.length,2);
});

test('market environment resolves both file and alias against the configured origin', t => {
  t.mock.method(require('../tools/market-session'), 'projectConfig', () => ({MARKET_ADMIN_BASE_URL:'https://qa.example:8443/market-admin'}));
  const previous = process.env.MARKET_ADMIN_BASE_URL;
  process.env.MARKET_ADMIN_BASE_URL = 'https://stale.invalid/market-admin';
  try {
    for (const ref of ['market-admin-test', 'environments/market-admin-test.json']) {
      const env = environmentConfig(ref);
      assert.equal(env.baseURL, 'https://qa.example:8443/market-admin/');
      assert.equal(env.systems['market-admin'].baseURL, env.baseURL);
      assert.equal(env.systems.dasheng.baseURL, 'https://qa.example:8443/newdz/home');
    }
  } finally {
    if (previous === undefined) delete process.env.MARKET_ADMIN_BASE_URL;
    else process.env.MARKET_ADMIN_BASE_URL = previous;
  }
});

test('missing configuration and stale admin handoffs fail before navigation', async () => {
  assert.throws(() => marketUrls(''), /BASE_URL_REQUIRED/);
  const environment = configureMarket({ market_admin_from_env: true }, 'https://qa.example/market-admin');
  const page = {
    url: () => environment.baseURL,
    locator: () => ({ first: () => ({ getAttribute: async () => 'http://old.example/newdz/home' }) }),
  };
  await assert.rejects(performGotoSystem(page, { system: 'dasheng' }, { environment }), /ORIGIN_MISMATCH/);
});

test('market login submits once on expiry and requires a real entry after login', async () => {
  const admin = 'https://qa.example/market-admin/';
  const config = { MARKET_ADMIN_BASE_URL: admin, MARKET_ADMIN_LOGIN_USER: 'test', MARKET_ADMIN_LOGIN_PASSWORD: 'test', MARKET_ADMIN_LOGIN_CODE: 'test' };
  for (const mode of ['valid', 'expired', 'rejected']) {
    let attempts = 0;
    const page = {
      url: () => admin,
      goto: async () => ({ ok: () => true, status: () => 200 }),
      request: { post: async () => { attempts++; return { status: () => 200 }; } },
      locator: () => ({
        first: () => ({ waitFor: async () => {} }),
        count: async () => Number(mode === 'valid' || (mode === 'expired' && attempts === 1)),
      }),
    };
    if (mode === 'rejected') await assert.rejects(authenticate(page, admin, config), /LOGIN_REJECTED/);
    else assert.equal(await authenticate(page, admin, config), mode === 'valid' ? 'reused' : 'refreshed');
    assert.equal(attempts, mode === 'valid' ? 0 : 1);
  }
});

test('market reloads project settings and refuses missing URL or stale override', t => {
  let value = 'https://one.invalid/market-admin';
  t.mock.method(require('../tools/market-session'), 'projectConfig', () => ({MARKET_ADMIN_BASE_URL:value}));
  const previous = process.env.PLAYWRIGHT_ENV_FILE;
  try {
    delete process.env.PLAYWRIGHT_ENV_FILE;
    assert.equal(environmentConfig('market-admin-test').baseURL, value+'/');
    value = 'https://two.invalid/market-admin';
    assert.equal(environmentConfig('market-admin-test').baseURL, value+'/');
    value = '';
    assert.throws(()=>environmentConfig('market-admin-test'), /MARKET_ADMIN_BASE_URL_REQUIRED/);
    process.env.PLAYWRIGHT_ENV_FILE = 'stale.json';
    assert.throws(()=>environmentConfig('market-admin-test'), /MARKET_ENVIRONMENT_OVERRIDE_DENIED/);
  } finally {
    if (previous === undefined) delete process.env.PLAYWRIGHT_ENV_FILE;
    else process.env.PLAYWRIGHT_ENV_FILE = previous;
  }
});
