'use strict';

// Literal oracle reviewed against requirement text, never derived from API output.
// This checks reporting aggregation over controlled rows, not upstream ETL classification.
const source = {
  requirement_id: '1166882899001024836',
  document: '.test-workbench/requirements/dingtalk-ydxXB52LJqe3rLMRHZapBKo7JqjMp697.md',
  rules: [
    '测剧：IAA/IAP广告创建数、当日总消耗；IAP ROI=两个业务线收入之和/消耗之和',
    '追剧：全域投放项目数之和、项目内抖音号之和',
    '2026-10-09用户确认：r3_total_income为24小时归因收入，R3 ROI=收入合计/消耗合计',
  ],
  confirmations: 'docs/runtime/drama-confirmed-rules.md',
  unresolved: ['IAA ROI分子及收入口径', '素材使用去重口径与user_create_needle_material_count映射'],
  deferred: ['用户已说明零消耗展示及舍入不重要，本轮不阻塞'],
};

function metricBaseline(date) {
  const books = ['41000000561', '41000003336'];
  const rows = books.flatMap((book, index) => [
    { cdate: date, book_id: book, drama_type: 2, user_name: '-1', needle_material_count: 10, dym_material_count: 20 },
    { cdate: date, book_id: book, drama_type: 2, user_name: 'fixture-person-a', needle_material_count: 10,
      iaa_cbo_plan_num: 2 + index, iaa_cbo_consume: 80 + index,
      iap_cbo_plan_num: 3 + index, iap_cbo_consume: 100, iap_cbo_income: 10,
      r3_plan_num: 4, r3_aweme_id_num: 2, r3_consume: 40, r3_total_income: 8 },
    { cdate: date, book_id: book, drama_type: 2, user_name: 'fixture-person-b', needle_material_count: 10,
      iaa_cbo_plan_num: 5, iaa_cbo_consume: 320,
      iap_cbo_plan_num: 6, iap_cbo_consume: 300, iap_cbo_income: 90,
      r3_plan_num: 7, r3_aweme_id_num: 5, r3_consume: 60, r3_total_income: 72 },
  ]);
  const expected = [
    { title: '选剧&素材生产', records: [{ '剧 ID': books[0], '针尖素材量': 10, '大盘 dym 素材量': 20 }] },
    { title: '测剧', records: [{ '剧 ID': books[0], 'IAA-cbo 基建量': 7, 'IAA-cbo 消耗': 400,
      'IAP-cbo 基建量': 9, 'IAP-cbo 消耗': 400, 'IAP-cbo ROI': 0.25 }] },
    { title: '追剧', records: [{ '剧 ID': books[0], 'R3 基建量': 11, 'R3 基建抖音号数': 7, 'R3 消耗': 100, 'R3 ROI': 0.8 }] },
  ];
  return { rows, expected, source };
}
function usageBaseline(date) {
  // A single person avoids confusing AVG(2,4)/10=30% with the agreed 6/20=30%.
  // Mapping the available report field to used-count is a probe assumption,
  // not proof that the upstream pipeline counts unique used material IDs.
  const rows = ['41000000561', '41000003336'].flatMap((book) => [
    { cdate: date, book_id: book, drama_type: 2, user_name: '-1', needle_material_count: 10, dym_material_count: 20 },
    { cdate: date, book_id: book, drama_type: 2, user_name: 'fixture-single-person', needle_material_count: 10,
      user_create_needle_material_count: 6, iaa_cbo_plan_num: 20, iap_cbo_plan_num: 0, r3_plan_num: 0,
      iaa_cbo_consume: 100, iaa_cbo_income: 30, iap_cbo_consume: 0, iap_cbo_income: 0, r3_consume: 0, r3_total_income: 0 },
  ]);
  return { rows, source: { ...source, rules: ['2026-10-09用户确认：6个去重已使用针尖素材/20个基建=30%，10个针尖素材总量不作分母'],
    acceptance_scope: 'conditional field-mapping probe; failure is a discrepancy requiring source mapping review',
    field_mapping_assumption: 'user_create_needle_material_count=used unique material count for one person; upstream mapping unverified',
    denominator_scope: 'only IAA=20, IAP=0, R3=0; mixed-channel denominator not inferred' },
    expected: [{ title:'测剧', records:[{ '剧 ID':'41000000561', 'IAA-cbo 基建量':20, 'IAP-cbo 基建量':0, '针尖素材使用率':'30.00%' }] }] };
}
module.exports = { metricBaseline, usageBaseline };
