'use strict';

const { loadSystemCatalog } = require('./project-config');

const STATUS_IDS = Object.freeze({ CROSS_SYSTEM: 'cross-system', UNKNOWN: 'unknown' });

function catalogSystemIds(catalog = loadSystemCatalog()) {
  const ids = Object.keys(catalog.systems || {});
  const aliases = ids.reduce((out, id) => {
    const alias = id.replace(/[^A-Za-z0-9]+/g, '_').toUpperCase();
    if (alias) out[alias] = id;
    return out;
  }, {});
  return Object.freeze({ ...aliases, ...STATUS_IDS });
}

// Backward-compatible export for existing callers. The values come from the
// project catalog; the routing engine itself does not contain business names.
const SYSTEM_IDS = catalogSystemIds();

function getCatalog(options = {}) {
  return options.catalog || loadSystemCatalog(options.catalogRef);
}

function normalizedRequirementText(source = {}, options = {}) {
  const visualEvidence = options.visualEvidence || source.visual_evidence || source.visualEvidence || [];
  return [
    source.title,
    source.content,
    source.description,
    ...(Array.isArray(visualEvidence) ? visualEvidence : [visualEvidence]),
  ].filter(Boolean).join('\n')
    .replace(/[\u3000\r\t]+/g, ' ')
    .replace(/[＆]/g, '&');
}

function toRegExp(pattern) {
  if (pattern instanceof RegExp) return pattern;
  return new RegExp(String(pattern), 'i');
}

function featureRules(system = {}) {
  return system.classifier?.features || [];
}

function collectSystemEvidence(text, systemId, options = {}) {
  const catalog = getCatalog(options);
  const rules = catalog.systems?.[systemId]?.classifier;
  const evidence = [];
  if (!rules) return evidence;
  for (const pattern of rules.explicit || []) {
    if (toRegExp(pattern).test(text)) evidence.push({ type: 'explicit', rule: String(pattern), weight: 100 });
  }
  for (const pattern of rules.routes || []) {
    if (toRegExp(pattern).test(text)) evidence.push({ type: 'route', rule: String(pattern), weight: 90 });
  }
  for (const feature of featureRules(catalog.systems[systemId])) {
    const patterns = feature.patterns || [];
    if (patterns.some((pattern) => toRegExp(pattern).test(text))) {
      evidence.push({
        type: 'feature',
        id: feature.id,
        label: feature.label || feature.id,
        weight: Number(feature.weight || 1),
      });
    }
  }
  return evidence;
}

function buildNavigationPlan(targetSystem, options = {}) {
  const catalog = getCatalog(options);
  const plan = catalog.navigation?.plans?.[targetSystem];
  if (plan) {
    return {
      entry_system: plan.entry_system ?? catalog.navigation?.default_entry_system ?? null,
      target_system: plan.target_system ?? targetSystem,
      handoff_required: plan.handoff_required ?? false,
      bootstrap_actions: Array.isArray(plan.bootstrap_actions)
        ? plan.bootstrap_actions
        : (targetSystem === STATUS_IDS.UNKNOWN ? [] : [{ action: 'goto-system', system: targetSystem }]),
      strategy: plan.strategy || '按系统目录执行导航，并在系统切换后验证目标身份。',
    };
  }
  if (targetSystem === STATUS_IDS.UNKNOWN) {
    return {
      entry_system: null,
      target_system: STATUS_IDS.UNKNOWN,
      handoff_required: null,
      bootstrap_actions: [],
      strategy: '系统归属未确认，禁止生成可执行 UI 路径。',
    };
  }
  const entrySystem = catalog.navigation?.default_entry_system || null;
  return {
    entry_system: entrySystem,
    target_system: targetSystem,
    handoff_required: Boolean(entrySystem && entrySystem !== targetSystem),
    bootstrap_actions: [{ action: 'goto-system', system: targetSystem }],
    strategy: '按系统目录执行导航，并在系统切换后验证目标身份。',
  };
}

function classifyRequirementSystem(source = {}, options = {}) {
  const catalog = getCatalog(options);
  const systemIds = Object.keys(catalog.systems || {});
  const text = normalizedRequirementText(source, options);
  const evidenceBySystem = Object.fromEntries(systemIds.map((id) => [id, collectSystemEvidence(text, id, { catalog })]));
  const scores = Object.fromEntries(systemIds.map((id) => [id, evidenceBySystem[id].reduce((sum, item) => sum + item.weight, 0)]));
  const explicitSystems = systemIds.filter((id) => evidenceBySystem[id].some((item) => item.type === 'explicit' || item.type === 'route'));
  const ranked = [...systemIds].sort((left, right) => scores[right] - scores[left]);
  const top = ranked[0];
  const second = ranked[1];
  const reasons = [];
  let targetSystem = STATUS_IDS.UNKNOWN;
  let confidence = 0;

  if (explicitSystems.length > 1) {
    targetSystem = STATUS_IDS.CROSS_SYSTEM;
    confidence = 0.99;
    reasons.push('同一需求命中多个系统的显式品牌或路由证据');
  } else if (explicitSystems.length === 1) {
    targetSystem = explicitSystems[0];
    confidence = 0.98;
    reasons.push('命中目标系统的显式品牌或路由证据');
  } else if (top && scores[top] >= 30 && scores[top] > (second ? scores[second] : 0) + 10) {
    targetSystem = top;
    confidence = Math.min(0.92, 0.65 + scores[top] / 200);
    reasons.push('命中目标系统的功能特征，且与其他系统存在明显分差');
  }

  for (const systemId of systemIds) {
    for (const item of evidenceBySystem[systemId].filter((entry) => entry.type === 'feature')) {
      reasons.push(`命中系统功能：${item.label}`);
    }
  }
  if (!reasons.length) reasons.push('未命中已登记的系统、路由或功能特征');

  const navigation = buildNavigationPlan(targetSystem, { catalog });
  const labels = Object.fromEntries(systemIds.map((id) => [id, catalog.systems[id].label || id]));
  const evidence = Object.fromEntries(systemIds.map((id) => [id, evidenceBySystem[id]]));
  return {
    target_system: targetSystem,
    system_label: targetSystem === STATUS_IDS.CROSS_SYSTEM
      ? (catalog.navigation?.plans?.[STATUS_IDS.CROSS_SYSTEM]?.label || '跨系统流程')
      : (labels[targetSystem] || '待确认'),
    confidence: Number(confidence.toFixed(2)),
    scores,
    evidence,
    reasons,
    navigation_strategy: navigation.strategy,
    navigation_plan: navigation,
    requires_manual_confirmation: targetSystem === STATUS_IDS.UNKNOWN,
    catalog_file: catalog.__file,
  };
}

function systemClassificationIssues(metadata = {}, options = {}) {
  if (!metadata.require_system_classification) return [];
  const catalog = getCatalog(options);
  const classification = metadata.system_classification || {};
  const target = metadata.target_system || classification.target_system;
  const allowed = new Set([...Object.keys(catalog.systems || {}), STATUS_IDS.CROSS_SYSTEM, STATUS_IDS.UNKNOWN]);
  const issues = [];
  if (!target) issues.push('missing metadata.target_system');
  else if (!allowed.has(target)) issues.push(`unsupported target system: ${target}`);
  if (target === STATUS_IDS.UNKNOWN) issues.push('target system is unknown');
  if (classification.requires_manual_confirmation) issues.push('target system requires manual confirmation');
  // A requirement can be cross-system while an individual case targets one concrete system.\n  // In that case the case target is the executable routing target, not a conflict.\n  if (classification.target_system && target && classification.target_system !== target\n    && classification.target_system !== STATUS_IDS.CROSS_SYSTEM) {\n    issues.push('metadata.target_system conflicts with system_classification.target_system');\n  }
  return issues;
}

function getSystemProfile(environment = {}, systemId) {
  const profile = environment.systems?.[systemId];
  if (!profile) throw new Error(`SYSTEM_PROFILE_NOT_FOUND: ${systemId}`);
  return profile;
}

function safeNavigationUrl(value) {
  try {
    const url = new URL(value);
    return `${url.origin}${url.pathname}${url.hash || ''}`;
  } catch {
    return String(value || '').split('?')[0];
  }
}

module.exports = {
  SYSTEM_IDS,
  STATUS_IDS,
  normalizedRequirementText,
  collectSystemEvidence,
  buildNavigationPlan,
  classifyRequirementSystem,
  systemClassificationIssues,
  getSystemProfile,
  safeNavigationUrl,
  catalogSystemIds,
};

