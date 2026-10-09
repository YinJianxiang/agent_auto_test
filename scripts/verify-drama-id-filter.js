'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');
const { loadEnvFile } = require('../tools/integrations/tapd');
const { snapshotAll } = require('../tools/business-actions');
const { recentDateRanges, withDataPrecondition } = require('../tools/data-preconditions');

async function main() {
  loadEnvFile();
  const dir = path.resolve(__dirname, '../.test-workbench/reports/drama-id-filter', new Date().toISOString().replace(/[:.]/g, '-'));
  fs.mkdirSync(dir, { recursive: true });
  const report = { checked_at: new Date().toISOString(), requirement: '1166882899001024836',
    scenario: '剧ID精准筛选，三个报表仅展示所选剧', scope: 'live read-only UI query; currently rendered rows only',
    outcome: 'BLOCKED', stage: 'login' };
  const browser = await chromium.launch({ headless: true });
  let page;
  try {
    const ctx = await browser.newContext();
    page = await ctx.newPage();
    report.network_failures = [];
    page.on('requestfailed', (req) => {
      const url = new URL(req.url());
      if (report.network_failures.length < 20) report.network_failures.push({
        path: url.origin + url.pathname, error: req.failure()?.errorText,
      });
    });
    const requests = new Map();
    page.on('request', (req) => {
      const match = new URL(req.url()).pathname.match(/\/needleReport\/(510[123])$/);
      if (match && req.method() === 'POST') requests.set(match[1], req);
    });
    page.setDefaultTimeout(15000);
    await page.goto('http://192.168.0.215:12121/market-admin/login', { timeout: 25000 });
    for (const [selector, name] of [['#username', 'MARKET_ADMIN_LOGIN_USER'], ['#password', 'MARKET_ADMIN_LOGIN_PASSWORD'], ['#validCode', 'MARKET_ADMIN_LOGIN_CODE']]) {
      if (!process.env[name]) throw new Error(`Missing configuration: ${name}`);
      await page.locator(selector).fill(process.env[name]);
    }
    await page.locator('#submitbtn').click();
    const entry = page.locator('a.J_menuItem[href*="/newdz/"]').first();
    await entry.waitFor({ state: 'attached' });
    report.stage = 'navigation';
    const href = await entry.getAttribute('href');
    report.stage = 'open-business-entry';
    await page.goto(new URL(href, page.url()).href, { timeout: 25000 });
    // Wait for the authenticated shell before changing routes; startup may reset the hash.
    await page.getByText('素材管理中心', { exact: true }).first().waitFor();
    await page.evaluate(() => { location.hash = '#/newdz/processmanage/bytedance/kanban'; });
    report.stage = 'wait-query-controls';
    const query = page.getByRole('button', { name: '查询', exact: true });
    await query.waitFor();
    report.stage = 'wait-report-sections';
    await page.locator('.process-section').first().waitFor();
    report.stage = 'baseline';
    await query.click();
    for (let i = 0; i < 40 && requests.size < 3; i++) await page.waitForTimeout(100);
    if (requests.size !== 3) throw new Error('Report query endpoints not observed; no guessed API calls');
    if (!!process.env.FILTER_BASELINE_START !== !!process.env.FILTER_BASELINE_END) throw new Error('Both explicit dates are required');
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
    const ranges = process.env.FILTER_BASELINE_START
      ? [{ startDate: process.env.FILTER_BASELINE_START, endDate: process.env.FILTER_BASELINE_END }]
      : recentDateRanges(today, Number(process.env.FILTER_LOOKBACK_DAYS || 14));
    report.stage = 'data-precondition';
    report.data_source = { paths: ['needleReport/5101', 'needleReport/5102', 'needleReport/5103'], table: 'ad_book_needle_report', datasource: 'MARKET_DATA_ADB_READ', strategy: 'reuse-existing', writer: 'not-verified' };
    const eventsFile = path.join(dir, 'data-events.jsonl');
    const precondition = await withDataPrecondition({ ranges,
      probe: async (range) => {
        const tables = [];
        for (const code of ['5101', '5102', '5103']) {
          const req = requests.get(code);
          const body = { ...req.postDataJSON(), ...range, bookIds: [] };
          const response = await ctx.request.post(req.url(), { data: body, timeout: 20000, maxRedirects: 0 });
          if (!response.ok()) throw new Error(`DATA_PROBE_HTTP_${response.status()}: ${code}`);
          let value;
          try { value = await response.json(); } catch { throw new Error(`DATA_PROBE_NOT_JSON: ${code}`); }
          if (Number(value.code) !== 200 || !Array.isArray(value.data)) throw new Error(`DATA_PROBE_CONTRACT_ERROR: ${code}`);
          tables.push(value.data);
        }
        return tables;
      },
      record: async (event) => fs.appendFileSync(eventsFile, `${JSON.stringify({ at: new Date().toISOString(), ...event })}\n`),
      execute: async (data) => {
    report.data_precondition = data;
    const chosenRange = data.range;
    {
      await page.getByPlaceholder('开始日期').click();
      await page.waitForTimeout(400);
      for (const date of [chosenRange.startDate, chosenRange.endDate]) {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error('Date must be YYYY-MM-DD');
        const [year, month, day] = date.split('-').map(Number);
        const panel = page.locator('.el-date-range-picker:visible .el-date-range-picker__content')
          .filter({ hasText: new RegExp(`${year}\\s*年\\s*${month}\\s*月`) });
        const cell = panel.locator('td.available:not(.prev-month):not(.next-month):not(.disabled)').filter({ hasText: new RegExp(`^\\s*${day}\\s*$`) });
        if (await cell.count() !== 1) {
          throw new Error('Requested calendar date cannot be uniquely located');
        }
        await cell.click();
      }
      report.date_range = [chosenRange.startDate, chosenRange.endDate];
      const actualDates = [await page.getByPlaceholder('开始日期').inputValue(), await page.getByPlaceholder('结束日期').inputValue()];
      if (JSON.stringify(actualDates) !== JSON.stringify(report.date_range)) throw new Error('Date picker did not retain the requested range');
    }
    // Wait for a stable rendered snapshot; this is not proof of backend consistency.
    async function settled() {
      let last = '', same = 0;
      for (let i = 0; i < 30; i++) {
        await page.waitForTimeout(500);
        const loading = await page.locator('.el-loading-mask:visible').count();
        const value = await snapshotAll(page);
        const signature = JSON.stringify(value);
        same = !loading && signature === last ? same + 1 : 0;
        if (same >= 3) return value;
        last = signature;
      }
      throw new Error('Rendered tables did not settle');
    }
    await query.click();
    const before = await settled();
    const idSet = (table) => {
      const column = table.headers.indexOf('剧 ID');
      if (column < 0) throw new Error('Required 剧 ID column missing');
      return new Set(table.rows.map((r) => r[column]).filter(Boolean));
    };
    const tables = Object.values(before);
    const sets = tables.map(idSet);
    const candidates = [...sets[0]].filter((id) => sets.every((set) => set.has(id)));
    report.baseline_counts = Object.fromEntries(Object.entries(before).map(([name, t]) => [name, t.rows.length]));
    if (!candidates.length) throw new Error('No existing drama present in all three rendered tables; cannot validate positive filtering');
    const chosen = data.bookId;
    if (!candidates.includes(chosen)) throw new Error('API_SAMPLE_NOT_VISIBLE_IN_UI');
    report.selected_drama_id = chosen;
    const counts = Object.fromEntries(Object.entries(before).map(([name, t]) => [name, t.rows.filter((r) => r[t.headers.indexOf('剧 ID')] === chosen).length]));
    report.stage = 'select-filter';
    const group = page.locator('.filter-item').filter({ has: page.getByPlaceholder('请输入剧ID或名称') });
    const input = group.locator('input.el-select__input');
    if (await input.count() !== 1) throw new Error('Drama search input is not uniquely bound');
    await input.click();
    await input.fill(chosen);
    const option = page.locator('.el-select-dropdown:visible .el-select-dropdown__item').filter({ hasText: chosen });
    await option.first().waitFor();
    if (await option.count() !== 1) throw new Error('Drama option is ambiguous; refusing to guess');
    await option.click();
    report.stage = 'query';
    await query.click();
    const after = await settled();
    report.tables = Object.entries(after).map(([name, t]) => ({ name, before_matching_rows: counts[name], actual_rows: t.rows.length,
      all_ids_match: [...idSet(t)].every((id) => id === chosen), nonempty: t.rows.length > 0,
      all_rows_have_id: t.rows.every((r) => r[t.headers.indexOf('剧 ID')]), count_preserved: t.rows.length === counts[name] }));
    report.outcome = report.tables.every((t) => t.nonempty && t.all_ids_match && t.all_rows_have_id && t.count_preserved) ? 'PASS' : 'FAIL';
    report.stage = 'complete';
    await page.screenshot({ path: path.join(dir, 'filtered.png'), fullPage: true });
    return report.outcome;
      },
    });
    report.data_precondition = precondition.data;
    if (precondition.data.status !== 'ready') {
      report.missing_data_plan = ['Need ADB rows for user_name=-1 and detail users for the same date/book', 'Verify upstream writer and ADB visibility before enabling preparation', 'Existing MySQL seed script is not a verified ADB writer'];
      throw new Error('NO_POSITIVE_TEST_DATA: no verified ADB writer; execution blocked');
    }
  } catch (error) {
    report.outcome = 'BLOCKED';
    // Do not include login response text, signed URLs, cookies or credential values.
    report.reason = error.name === 'TimeoutError' ? `Timeout during ${report.stage}` : error.message.split('\n')[0];
    if (page) {
      const current = new URL(page.url());
      report.page_path = current.origin + current.pathname;
      report.target_route_retained = current.hash === '#/newdz/processmanage/bytedance/kanban';
      report.query_button_count = await page.getByRole('button', { name: '查询', exact: true }).count().catch(() => null);
      await page.screenshot({ path: path.join(dir, 'blocked.png'), fullPage: true }).catch(() => {});
    }
  } finally {
    await browser.close();
    fs.writeFileSync(path.join(dir, 'report.json'), `${JSON.stringify(report, null, 2)}\n`);
  }
  console.log(JSON.stringify({ report_file: path.join(dir, 'report.json'), ...report }, null, 2));
  if (report.outcome !== 'PASS') process.exitCode = 1;
}
main().catch((error) => { console.error(error.name); process.exitCode = 1; });
