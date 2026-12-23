'use strict';

const { chromium } = require('playwright');
const fs = require('node:fs');
const path = require('node:path');
const { parseEnv } = require('node:util');
const configFile = path.resolve(__dirname, '..', '.env');
function projectConfig() {
  if (!fs.existsSync(configFile)) throw Error('PROJECT_ENV_MISSING');
  if (!fs.lstatSync(configFile).isFile()) throw Error('INVALID_PROJECT_ENV');
  return parseEnv(fs.readFileSync(configFile, 'utf8').replace(/^\uFEFF/, ''));
}
function projectUrls() {
  return marketUrls(module.exports.projectConfig().MARKET_ADMIN_BASE_URL);
}
const { waitForCondition } = require('./ui-wait');

const entrySelector = 'a.J_menuItem[href*="/newdz/"]';

function marketUrls(value) {
  if (!value) throw Error('MARKET_ADMIN_BASE_URL_REQUIRED');
  let admin;
  try { admin = new URL(value); } catch { throw Error('INVALID_MARKET_ADMIN_BASE_URL'); }
  if (!['https:', 'http:'].includes(admin.protocol) || admin.username || admin.password ||
      admin.search || admin.hash || !/^\/market-admin\/?$/.test(admin.pathname)) {
    throw Error('INVALID_MARKET_ADMIN_BASE_URL');
  }
  return { admin: admin.origin + '/market-admin/', home: admin.origin + '/newdz/home' };
}

function configureMarket(environment, value) {
  const urls = marketUrls(value);
  const systems = { ...environment.systems };
  systems['market-admin'] = { ...systems['market-admin'], baseURL: urls.admin };
  systems.dasheng = { ...systems.dasheng, baseURL: urls.home, entrySelector };
  return { ...environment, baseURL: urls.admin, systems };
}

// The top menu can become clickable before the SPA selects its default page.
// A click during that interval can be overwritten by the initial redirect.
async function waitForMarketMenu(page, control, home, timeout) {
  const entry = new URL(home);
  function initializing(current) {
    const route = current.hash.slice(1).split('?')[0].replace(/\/$/, '');
    return current.pathname === entry.pathname && (!route || route === entry.pathname);
  }
  if (!initializing(new URL(page.url()))) return;
  let previous;
  await waitForCondition(async () => {
    const current = new URL(page.url());
    if (current.origin !== entry.origin) throw Error('MARKET_ORIGIN_MISMATCH');
    const unchanged = previous === current.href;
    previous = current.href;
    if (initializing(current)) return false;
    return unchanged && await control.isVisible() && page.url() === current.href;
  }, { timeout, stable: Math.min(300, Math.floor(timeout / 3)), message:'MARKET_MENU_NOT_READY' });
}

async function openAdmin(page, admin) {
  const response = await page.goto(admin, { waitUntil: 'domcontentloaded', timeout: 20000 });
  if (new URL(page.url()).origin !== new URL(admin).origin) throw Error('MARKET_ORIGIN_MISMATCH');
  if (response?.status() === 401) return false;
  if (!response?.ok()) throw Error('MARKET_ADMIN_HTTP_' + response?.status());
  const markers = page.locator(entrySelector + ', #username, input[type="password"]');
  await markers.first().waitFor({ state: 'attached', timeout: 10000 })
    .catch(() => { throw Error('MARKET_ENTRY_OR_LOGIN_MISSING'); });
  return await page.locator(entrySelector).count() > 0;
}

async function authenticate(page, admin, config = module.exports.projectConfig()) {
  if (marketUrls(config.MARKET_ADMIN_BASE_URL).admin !== admin) throw Error('MARKET_ORIGIN_MISMATCH');
  if (await openAdmin(page, admin)) return 'reused';
  const { MARKET_ADMIN_LOGIN_USER: username, MARKET_ADMIN_LOGIN_PASSWORD: password,
    MARKET_ADMIN_LOGIN_CODE: code } = config;
  if (!username || !password || !code) throw Error('MARKET_LOGIN_CONFIG_REQUIRED');
  const response = await page.request.post(new URL('login', admin).href, {
    form: { username, password, code, photo: '' }, maxRedirects: 0, timeout: 20000,
  });
  if (![200, 302].includes(response.status()) || !await openAdmin(page, admin)) {
    throw Error('MARKET_LOGIN_REJECTED');
  }
  return 'refreshed';
}

async function internal(browser, config) {
  if (!config) config = module.exports.projectConfig();
  const { admin } = marketUrls(config.MARKET_ADMIN_BASE_URL);
  const context = await browser.newContext();
  try {
    const page = await context.newPage();
    const login = await authenticate(page, admin, config);
    const href = await page.locator(entrySelector).first().getAttribute('href');
    const entry = new URL(href, page.url());
    if (entry.origin !== new URL(admin).origin || !entry.pathname.startsWith('/newdz/')) {
      throw Error('MARKET_ENTRY_ORIGIN_MISMATCH');
    }
    await page.goto(entry.href, { waitUntil: 'domcontentloaded' });
    await page.locator('.el-menu-item:visible, .el-sub-menu:visible, [role="menuitem"]:visible')
      .first().waitFor({ timeout: 15000 }).catch(() => { throw Error('MARKET_MENU_NOT_READY'); });
    if (new URL(page.url()).origin !== entry.origin) throw Error('MARKET_ORIGIN_MISMATCH');
    return { context, page, login };
  } catch (error) {
    await context.close();
    throw error;
  }
}

module.exports = { chromium, internal, authenticate, configureMarket, marketUrls, waitForMarketMenu, projectConfig, projectUrls };

if (require.main === module) {
  (async () => {
    const urls = projectUrls();
    if (process.argv.includes('--url-only')) {
      console.log(JSON.stringify({configFile, baseURL: urls.admin}));
      return;
    }
    const browser = await chromium.launch({ headless: true });
    try {
      const { page, login } = await internal(browser);
      console.log(JSON.stringify({ status: 'READY', origin: new URL(page.url()).origin, login }));
    } finally { await browser.close(); }
  })().catch(error => {
    const code = /^[A-Z_0-9]+$/.test(error.message) ? error.message : 'MARKET_CONNECTION_FAILED';
    console.error(JSON.stringify({ status: 'BLOCKED', code }));
    process.exitCode = 1;
  });
}
