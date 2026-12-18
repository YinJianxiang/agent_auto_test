'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { authenticate, configureMarket, marketUrls } = require('../tools/market-session');
const { environmentConfig, performGotoSystem } = require('../tools/playwright-runner');

test('market environment resolves both file and alias against the configured origin', () => {
  const previous = process.env.MARKET_ADMIN_BASE_URL;
  process.env.MARKET_ADMIN_BASE_URL = 'https://qa.example:8443/market-admin';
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
  const config = { MARKET_ADMIN_LOGIN_USER: 'test', MARKET_ADMIN_LOGIN_PASSWORD: 'test', MARKET_ADMIN_LOGIN_CODE: 'test' };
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
