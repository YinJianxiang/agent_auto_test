'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { analyzeRequirement } = require('../tools/requirement-analysis');

test('analyzes TAPD requirements locally without an analysis service', () => {
  const analysis = analyzeRequirement({
    workspace_id: '1', story_id: '2', title: '支付需求',
    content: '# 支付需求\n- 支付成功后展示订单\n- 支付失败时允许重试',
  });
  assert.equal(analysis.source, 'local');
  assert.deepEqual(analysis.result.test_scope, ['支付成功后展示订单', '支付失败时允许重试']);
});
