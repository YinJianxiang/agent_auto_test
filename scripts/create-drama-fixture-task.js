'use strict';
const path = require('node:path');
const { spawn } = require('node:child_process');
const { ROOT, writeDocument, sha256File } = require('../tools/common');
const { createTestTask } = require('../tools/test-task-state');
const { createRun } = require('../tools/run-state');
const { loadEnvFile } = require('../tools/integrations/tapd');

function build(date) {
  const books = ['41000000561', '41000003336'];
  const rows = books.flatMap((book) => ['-1', 'fixture-person'].map((user) => ({
    cdate: date, book_id: book, drama_type: 2, user_name: user,
    needle_material_count: 10, dym_material_count: 20, user_create_needle_material_count: 2,
    iaa_cbo_plan_num: 2, iaa_cbo_consume: 100, iaa_cbo_income: 30,
    iap_cbo_plan_num: 2, iap_cbo_consume: 100, iap_cbo_income: 50,
    r3_plan_num: 2, r3_consume: 100, r3_total_income: 80, r3_aweme_id_num: 1,
  })));
  const query = { action: 'click', selector: { role: 'button', name: '查询', exact: true } };
  const target = '${RESULT:fixtures.dramas.rows.0.book_id}';
  const actions = [
    { action: 'goto', url: 'http://192.168.0.215:12121/market-admin/login' },
    ...[['#username','MARKET_ADMIN_LOGIN_USER'],['#password','MARKET_ADMIN_LOGIN_PASSWORD'],['#validCode','MARKET_ADMIN_LOGIN_CODE']]
      .map(([selector, valueFromEnv]) => ({ action: 'fill', selector, valueFromEnv })),
    { action: 'click', selector: '#submitbtn' },
    { action: 'expect-visible', selector: 'a.J_menuItem[href*="/newdz/"]' },
    { action: 'goto-system', system: 'drama' },
    { action: 'expect-visible', selector: { role: 'menuitem', name: '素材管理中心' } },
    { action: 'goto', url: 'http://192.168.0.215/newdz/home#/newdz/processmanage/bytedance/kanban' },
    { action: 'expect-visible', selector: '.process-section >> nth=0' },
    { action: 'set-date-range', mode: 'calendar', value: [date, date] },
    query,
    { action: 'assert-three-table-filter-linkage', expected_rows: [2,2,2] },
    ...['选剧&素材生产','测剧','追剧'].flatMap((table) => books.map((book) => ({ action: 'assert-row', table, predicate: { book_id: book } }))),
    { action: 'remote-select', selector: '.filter-item:has(input[placeholder="请输入剧ID或名称"]) input.el-select__input', search: target, option: target },
    query,
    { action: 'assert-three-table-filter-linkage', expected_rows: [1,1,1] },
    { action: 'assert-all-rows', predicate: { book_id: target }, screenshot: true },
  ];
  return { rows, actions };
}
async function main() {
  loadEnvFile();
  const date = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai', year:'numeric', month:'2-digit', day:'2-digit' }).format(new Date());
  let { rows, actions } = build(date);
  let metricSource;
  const observation = process.argv.find((arg) => arg.startsWith('--observe-boundary='))?.split('=')[1];
  const usageProbe = process.argv.includes('--usage');
  if (Number(Boolean(observation)) + Number(usageProbe) + Number(process.argv.includes('--metrics')) > 1) throw new Error('SELECT_ONE_BASELINE_MODE');
  if (observation && !['zero','null','rounding'].includes(observation)) throw new Error('INVALID_BOUNDARY_OBSERVATION');
  if (observation) {
    const baseline = require('../projects/market-system/drama-metric-baseline').metricBaseline(date);
    rows = baseline.rows;
    for (const row of rows.filter((r) => r.user_name !== '-1')) {
      const a = row.user_name.endsWith('-a');
      row.user_create_needle_material_count = a ? 2 : 4;
      row.iaa_cbo_consume = row.iap_cbo_consume = row.r3_consume = observation === 'null' ? null : observation === 'zero' ? 0 : 100;
      row.iaa_cbo_income = row.iap_cbo_income = row.r3_total_income = observation === 'null' ? null : observation === 'zero' ? 10 : a ? 12 : 13;
    }
    for (const title of ['测剧','追剧']) actions.push({ action:'inspect-table', mode:'row-format', captureRows:true,
      selector: `.process-section:has(.module-title:text-is("${title}"))` });
  }
  if (process.argv.includes('--metrics') || usageProbe) {
    const baselines = require('../projects/market-system/drama-metric-baseline');
    const baseline = (usageProbe ? baselines.usageBaseline : baselines.metricBaseline)(date);
    if (process.argv.includes('--metric-negative-control') && !usageProbe) {
      baseline.expected[1].records[0]['IAP-cbo ROI'] = 0.20;
      baseline.source = { ...baseline.source, negative_control: 'Deliberately wrong unweighted ROI 0.20; expected test outcome FAIL' };
    }
    rows = baseline.rows;
    metricSource = { ...baseline.source, revision: `sha256:${sha256File(path.join(ROOT, baseline.source.document))}`,
      confirmation_revision: `sha256:${sha256File(path.join(ROOT, baseline.source.confirmations))}` };
    for (const { title, records } of baseline.expected) actions.push({ action: 'expect-table-records',
      selector: `.process-section:has(.module-title:text-is("${title}"))`, keyColumns: ['剧 ID'], records });
  }
  if (process.argv.includes('--negative-control')) actions.push({ action: 'expect-text', selector: 'body', text: 'INTENTIONALLY_ABSENT_NEGATIVE_CONTROL_1166882899001024836' });
  const stamp = `${Date.now()}`;
  const caseFile = path.join(ROOT, '.test-workbench', 'drama-standard', stamp, 'cases.json');
  writeDocument(caseFile, { metadata: { requirement_id: '1166882899001024836',
    source: 'https://www.tapd.cn/tapd_fe/66882899/story/detail/1166882899001024836',
    metric_source: metricSource,
    boundary_observation: observation ? { variant: observation, business_acceptance: 'PENDING_RULE_CONFIRMATION', note: 'Run PASS only validates execution/filtering and observation, not boundary semantics' } : undefined,
    scope: metricSource ? '剧ID筛选与独立指标汇总预期；不验证ETL及待确认口径' : '剧ID精准筛选三表联动；人工隔离投放组；不验证ETL/组名/指标口径' },
    cases: [{ case_id: 'DRAMA-ID-FIXTURE', title: metricSource ? '剧ID筛选与独立指标汇总校验' : '剧ID精准筛选三表联动',
      steps: ['准备两个剧的数据', '选择当天日期', '按目标剧ID筛选', '检查三表'],
      expected: metricSource ? '筛选结果及指标与独立配方预期一致，详见expect-table-records' : '筛选前三表各含两个剧；筛选后三表各一行且仅目标剧', actions }] });
  const created = createTestTask({ schema_version: 1, test_task_id: `DRAMA-STANDARD-${stamp}`, title: '过程管理自动造数验收', status: 'planned',
    case_source: { kind: 'file', ref: path.relative(ROOT, caseFile), revision: `sha256:${sha256File(caseFile)}` },
    selection: { mode: 'all' }, environment_ref: 'drama-fixture-test', actors: { primary: { account_profile: 'market-admin-test' } },
    execution_policy: { allowed: ['ui-write','test-data-create','direct-db-write','db-read'], forbidden: [] }, data_refs: [],
    data_fixtures: [{ id: 'dramas', table: 'report', rows,
      checks: [{ sql: 'SELECT book_id FROM ad_book_needle_report WHERE cdate = ? AND deploy_group <> ?', params: [date, '${FIXTURE:lease}'], rowCount: 0 }] }] });
  const run = createRun({ taskFile: created.file });
  console.log(JSON.stringify({ task_file: created.file, run_file: run.file,
    execute: `npm run execute -- --run "${run.file}"` }, null, 2));
  if (process.argv.includes('--execute')) {
    const code = await new Promise((resolve, reject) => {
      const child = spawn(process.execPath, [path.join(ROOT, 'tools/playwright-cli.js'), '--run', run.file], { stdio:'inherit', windowsHide:true });
      child.on('error', reject); child.on('exit', resolve);
    });
    const final = require('../tools/run-state').loadRun(run.file);
    if (code !== 0 || final.summary?.outcome !== 'PASS') process.exitCode = 1;
  }
}
if (require.main === module) main().catch((error) => { console.error(error.message); process.exitCode = 1; });
module.exports = { build };
