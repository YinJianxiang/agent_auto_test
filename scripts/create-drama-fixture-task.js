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
    { action: 'goto', url: 'https://qatmarket.dzods.cn/market-admin/login' },
    ...[['#username','MARKET_ADMIN_LOGIN_USER'],['#password','MARKET_ADMIN_LOGIN_PASSWORD'],['#validCode','MARKET_ADMIN_LOGIN_CODE']]
      .map(([selector, valueFromEnv]) => ({ action: 'fill', selector, valueFromEnv })),
    { action: 'click', selector: '#submitbtn' },
    { action: 'expect-visible', selector: 'a.J_menuItem[href*="/newdz/"]' },
    { action: 'goto-system', system: 'drama' },
    { action: 'expect-visible', selector: { role: 'menuitem', name: '素材管理中心' } },
    { action: 'goto', url: 'https://qatmarket.dzods.cn/newdz/home#/newdz/processmanage/bytedance/kanban' },
    { action: 'expect-visible', selector: '.process-section >> nth=0' },
    { action: 'set-date-range', mode: 'calendar', value: [date, date] },
    query,
    { action: 'assert-three-table-filter-linkage', expected_rows: [2,2,2] },
    ...['选剧&素材生产','测剧','追剧'].flatMap((table) => books.map((book) => ({ action: 'assert-row', table, predicate: { book_id: book } }))),
    { action: 'remote-select', selector: { label:'剧名/剧', input_css:'input.el-select__input' }, search: target, option: target },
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
  const searchProbe = process.argv.includes('--search');
  const peopleProbe = process.argv.includes('--people');
  const exactProbe = process.argv.includes('--exact-id');
  if (exactProbe) {
    const index = actions.findIndex(a=>a.action==='remote-select');
    actions.splice(index,0,...[
      {search:'41000000561',present:['41000000561']},
      {search:'4100000056',absent:['41000000561']},
    ].map(spec=>({action:'expect-remote-options',selector:{label:'剧名/剧',input_css:'input.el-select__input'},response_path_suffix:'/data/1097',search_field:'keyword',id_field:'bookId',...spec})));
  }
  if (peopleProbe) {
    rows = require('../projects/market-system/domains/drama/metric-baseline').metricBaseline(date).rows;
    actions.push(
      {action:'click',selector:'label.el-radio-button:has-text("按人")'},
      {action:'assert-three-table-filter-linkage',expected_rows:[1,2,2]},
      {action:'expect-table-column',tables:['测剧','追剧'],column:'负责人'},
      {action:'expect-table-column-absent',tables:['选剧&素材生产'],column:'负责人'},
      {action:'assert-all-rows',predicate:{book_id:'41000000561'},screenshot:true},
      ...[
        {title:'测剧',records:[
          {'负责人':'fixture-person-a','IAP-cbo 基建量':3,'IAP-cbo 消耗':100,'IAP-cbo ROI':0.1},
          {'负责人':'fixture-person-b','IAP-cbo 基建量':6,'IAP-cbo 消耗':300,'IAP-cbo ROI':0.3},
        ]},
        {title:'追剧',records:[
          {'负责人':'fixture-person-a','R3 基建量':4,'R3 消耗':40,'R3 ROI':0.2},
          {'负责人':'fixture-person-b','R3 基建量':7,'R3 消耗':60,'R3 ROI':1.2},
        ]},
      ].map(({title,records})=>({action:'expect-table-records',adapter:'element-ui',selector:`.process-section:has(.module-title:text-is("${title}"))`,keyColumns:['负责人'],records})),
      {action:'click',selector:'label.el-radio-button:has-text("按组")'},
      {action:'assert-three-table-filter-linkage',expected_rows:[1,1,1]},
    );
  }
  if (searchProbe) {
    const selector = { label:'剧名/剧', input_css:'input.el-select__input' };
    const query = { action: 'click', selector: { role: 'button', name: '查询', exact: true }, response_path_suffix:'/needleReport/5101', request_fields:['bookIds'] };
    actions.push(
      { action: 'remote-select', selector, search: '41000003336', option: '41000003336' }, query,
      { action: 'assert-three-table-filter-linkage', expected_rows: [2,2,2] },
      ...['选剧&素材生产','测剧','追剧'].flatMap((table) => ['41000000561','41000003336'].map((book) => ({ action:'assert-row', table, predicate:{book_id:book} }))),
      { action:'goto', url:'https://qatmarket.dzods.cn/newdz/home#/newdz/processmanage/bytedance/kanban' },
      { action:'reload' },
      { action:'expect-visible', selector:'.process-section >> nth=0' },
      { action:'set-date-range', mode:'calendar', value:[date,date] },
      { action:'remote-select', selector, search:'盛大飞行', option:'41000000561' }, query,
      { action:'assert-three-table-filter-linkage', expected_rows:[1,1,1] },
      { action:'assert-all-rows', predicate:{book_id:'41000000561'}, screenshot:true },
    );
  }
  let metricSource;
  const observation = process.argv.find((arg) => arg.startsWith('--observe-boundary='))?.split('=')[1];
  const usageProbe = process.argv.includes('--usage');
  if (Number(Boolean(observation)) + Number(usageProbe) + Number(searchProbe) + Number(peopleProbe) + Number(exactProbe) + Number(process.argv.includes('--metrics')) > 1) throw new Error('SELECT_ONE_BASELINE_MODE');
  if (observation && !['zero','null','rounding'].includes(observation)) throw new Error('INVALID_BOUNDARY_OBSERVATION');
  if (observation) {
    const baseline = require('../projects/market-system/domains/drama/metric-baseline').metricBaseline(date);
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
    const baselines = require('../projects/market-system/domains/drama/metric-baseline');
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
    search_source: searchProbe ? { rules:['R08','R09'], sample_name:'你是我的盛大飞行', name_source:'ad_book_mark; 2026-10-10 read-only lookup', limitations:'ID精确命中；尚未验证ID片段不匹配。剧名样本依赖已有主数据。' } : undefined,
    exact_id_source: exactProbe ? {rule:'R08',expected:'完整41000000561包含目标；片段4100000056不包含目标',scope:'远程搜索返回候选，非全部数字输入组合'} : undefined,
    people_source: peopleProbe ? {rules:['R05','R06'],verified:'受控user_name展示、每人IAP与R3数值；未关联真实员工主数据',limitations:'不验证上游人员归属、真实姓名或权限'} : undefined,
    scope: peopleProbe ? '按人后首表保持汇总、后两表拆为两人；切回按组恢复汇总；不验证人员名称映射' : searchProbe ? '剧ID命中、两剧多选及剧名部分匹配，三表实际结果校验；不验证ETL' : metricSource ? '剧ID筛选与独立指标汇总预期；不验证ETL及待确认口径' : '剧ID精准筛选三表联动；人工隔离投放组；不验证ETL/组名/指标口径' },
    cases: [{ case_id: 'DRAMA-ID-FIXTURE', title: peopleProbe ? '按组与按人三表粒度切换' : searchProbe ? '剧ID命中、多选与剧名模糊筛选三表校验' : metricSource ? '剧ID筛选与独立指标汇总校验' : '剧ID精准筛选三表联动',
      steps: peopleProbe ? ['准备两剧、每剧两个人员明细', '按目标剧ID筛选', '切换按人并核对三表行数和负责人列', '切回按组核对汇总行数'] : searchProbe ? ['准备两个剧的数据', '按完整ID选择第一剧，核对三表各1行', '加选第二剧，核对请求包含两ID且三表各2行', '重新打开页面，用部分名称搜索第一剧，核对三表各1行'] : ['准备两个剧的数据', '选择当天日期', '按目标剧ID筛选', '检查三表'],
      expected: peopleProbe ? '单剧按组各表1行；按人分别1/2/2行，后两表出现负责人列；切回按组各1行' : searchProbe ? 'ID选一剧各表1行；再选第二剧各表2行且包含两个ID；清空后以部分剧名搜索，选中目标剧后各表1行且ID一致' : metricSource ? '筛选结果及指标与独立配方预期一致，详见expect-table-records' : '筛选前三表各含两个剧；筛选后三表各一行且仅目标剧', actions }] });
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
