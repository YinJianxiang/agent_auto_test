'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { metricBaseline } = require('../projects/market-system/domains/drama/metric-baseline');
const { assertTableRecords } = require('../tools/table-records');

test('R3 oracle uses confirmed 24h income totals and rejects average of row ROIs', () => {
  const record = metricBaseline('2026-10-09').expected[2].records[0];
  const headers = Object.keys(record);
  const action = { selector:'table', keyColumns:['剧 ID'], records:[record] };
  const valid = ['41000000561','11','7','100.00','0.80'];
  assertTableRecords(headers, [valid], action);
  const wrong = [...valid]; wrong[4] = '0.70';
  assert.throws(() => assertTableRecords(headers, [wrong], action), /R3 ROI/);
});

test('usage probe separates the confirmed plan denominator from the existing material denominator', () => {
  const baseline = require('../projects/market-system/domains/drama/metric-baseline').usageBaseline('2026-10-09');
  const detail = baseline.rows.filter((r) => r.book_id === '41000000561' && r.user_name !== '-1');
  assert.equal(detail.length, 1, 'two people could accidentally hide the wrong AVG denominator');
  assert.equal(detail[0].user_create_needle_material_count, 6);
  assert.equal(detail[0].iaa_cbo_plan_num, 20);
  assert.match(baseline.source.field_mapping_assumption, /unverified/);
  const records = baseline.expected[0].records;
  const action = { selector:'table', keyColumns:['剧 ID'], records };
  assertTableRecords(Object.keys(records[0]), [['41000000561','20','0','30.00%']], action);
  assert.throws(() => assertTableRecords(Object.keys(records[0]), [['41000000561','20','0','60.00%']], action), /针尖素材使用率/);
});

test('independent metric expectations reject bad aggregation, average ROI, blanks and duplicate rows', () => {
  const { expected } = metricBaseline('2026-09-30');
  const records = expected[1].records;
  const action = { selector: 'table', keyColumns: ['剧 ID'], records };
  const headers = Object.keys(records[0]);
  const valid = ['41000000561', '7', '400.00', '9', '400.00', '0.25'];
  const result = assertTableRecords(headers, [valid], action);
  assert.equal(result.comparisons.find((c) => c.column === 'IAP-cbo ROI').expected, 0.25);
  for (const [index, wrong] of [[1,'5'],[2,'320'],[3,'18'],[4,'800'],[5,'0.20'],[5,'0.40'],[5,''],[5,'25%']]) {
    const mutant = [...valid]; mutant[index] = wrong;
    assert.throws(() => assertTableRecords(headers, [mutant], action), /ASSERTION_FAILED/);
  }
  assert.throws(() => assertTableRecords(headers, [], action), /record count/);
  assert.throws(() => assertTableRecords(headers, [valid, valid], action), /record count/);
});
