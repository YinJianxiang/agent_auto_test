'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  classifyRequirementSystem,
  buildNavigationPlan,
  systemClassificationIssues,
  safeNavigationUrl,
} = require('../tools/system-routing');
const { actionValidationIssues } = require('../tools/action-contract');
const { makeDraftCase } = require('../tools/requirement-analysis');
const { performGotoSystem, systemTargetUrl } = require('../tools/playwright-runner');

test('classifies the process-management requirement as Dasheng', () => {
  const result = classifyRequirementSystem({
    title: '字节渠道-过程管理需求',
    content: '一级菜单投放过程管理，三级菜单包含投放过程管理、测出素材明细；报表包含选剧&素材生产、测剧、追剧。',
  });
  assert.equal(result.target_system, 'dasheng');
  assert.ok(result.confidence >= 0.9);
});

test('classifies explicit legacy and cross-system requirements', () => {
  assert.equal(classifyRequirementSystem({ content: '在点众智投平台 /market-admin/system/menu 修改菜单' }).target_system, 'market-admin');
  assert.equal(classifyRequirementSystem({ content: '先登录 Market Admin，再跳转大圣投放系统 /newdz/home' }).target_system, 'cross-system');
});

test('feature evidence classifies Dasheng without relying on a page search', () => {
  const result = classifyRequirementSystem({
    title: '\u81ea\u52a8\u6295\u653e\u89c4\u5219',
    content: '\u65b0\u589e\u81ea\u52a8\u6295\u653e\u89c4\u5219\uff0c\u914d\u7f6e\u4e1a\u52a1\u7ebf\u3001\u5e73\u53f0\u3001\u6295\u653e\u573a\u666f\u548c\u6267\u884c\u65f6\u95f4\u3002',
    visualEvidence: ['page route /newdz/assets/index.isEntry.js'],
  });
  assert.equal(result.target_system, 'dasheng');
  assert.equal(result.navigation_plan.handoff_required, true);
  assert.equal(result.navigation_plan.bootstrap_actions[0].action, 'goto-system');
  assert.ok(result.evidence.dasheng.some((item) => item.id === 'delivery-automation'));
});

test('builds distinct navigation plans for legacy, Dasheng, and unknown requirements', () => {
  assert.equal(buildNavigationPlan('market-admin').handoff_required, false);
  assert.equal(buildNavigationPlan('dasheng').entry_system, 'market-admin');
  assert.equal(buildNavigationPlan('unknown').bootstrap_actions.length, 0);
});

test('requirement draft persists the routing decision for later case generation', () => {
  const classification = classifyRequirementSystem({ content: '/newdz/home' });
  const draft = makeDraftCase(
    { workspace_id: '1', story_id: '2', title: 'Routing draft', content: '/newdz/home', url: 'https://tapd.example/story/2' },
    { result: { summary: 'ok', test_scope: ['open target page'] } },
    classification,
  );
  assert.equal(draft.metadata.require_system_classification, true);
  assert.equal(draft.metadata.target_system, 'dasheng');
  assert.equal(draft.metadata.navigation_plan.handoff_required, true);
});

test('allows a concrete case target inside a cross-system requirement', () => {
  const issues = systemClassificationIssues({
    require_system_classification: true,
    target_system: 'dasheng',
    system_classification: { target_system: 'cross-system' },
  });
  assert.deepEqual(issues, []);
});

test('unknown classification blocks executable cases when classification is required', () => {
  assert.match(systemClassificationIssues({
    require_system_classification: true,
    target_system: 'unknown',
    system_classification: { target_system: 'unknown', requires_manual_confirmation: true },
  }).join(' '), /unknown|manual confirmation/);
});

test('goto-system validates system and strips credentials from reported URLs', () => {
  assert.match(actionValidationIssues([{ action: 'goto-system' }]).join(' '), /system is required/);
  assert.equal(safeNavigationUrl('http://example.test/newdz/home?Authorization=secret#/page'), 'http://example.test/newdz/home#/page');
  assert.equal(systemTargetUrl('http://example.test/newdz/home', '#/newdz/demo'), 'http://example.test/newdz/home#/newdz/demo');
});

test('goto-system resolves a dynamic entry then opens the requested route', async () => {
  const visits = [];
  const page = {
    current: 'http://legacy.test/market-admin/',
    locator: () => ({
      first: () => ({ getAttribute: async () => 'http://dasheng.test/newdz/home?token=secret' }),
    }),
    url() { return this.current; },
    goto: async function goto(url) { this.current = url; visits.push(url); },
    title: async () => '点众智投系统',
    waitForTimeout: async () => {},
  };
  const result = await performGotoSystem(page, {
    action: 'goto-system', system: 'dasheng', path: '#/newdz/processmanage/bytedance/kanban',
  }, {
    environment: {
      systems: {
        dasheng: {
          baseURL: 'http://dasheng.test/newdz/home',
          entrySelector: 'a[href*="/newdz/"]',
          urlIncludes: '/newdz/',
          titleIncludes: '点众智投系统',
        },
      },
    },
    values: {},
  });
  assert.equal(visits.length, 2);
  assert.equal(visits[1], 'http://dasheng.test/newdz/home#/newdz/processmanage/bytedance/kanban');
  assert.equal(result.url, 'http://dasheng.test/newdz/home#/newdz/processmanage/bytedance/kanban');
});

