'use strict';

const { readDocument, resolveProjectPath, sha256File } = require('./common');

function loadControl(ref) {
  if (!ref || typeof ref.catalog !== 'string' || !ref.field || !ref.revision) throw new Error('CONTROL_REFERENCE_REQUIRED');
  const file = resolveProjectPath(ref.catalog);
  if (`sha256:${sha256File(file)}` !== ref.revision) throw new Error('CONTROL_CATALOG_CHANGED');
  const catalog = readDocument(file);
  const control = Object.hasOwn(catalog.controls || {}, ref.field) && catalog.controls[ref.field];
  if (catalog.schema_version !== 1 || !control || !catalog.page?.url || !control.type || !control.selector) throw new Error('CONTROL_DEFINITION_REQUIRED');
  if (!['equals', 'startsWith'].includes(catalog.page.operator || 'equals')) throw new Error('CONTROL_PAGE_OPERATOR_INVALID');
  const candidates = [control.selector, ...(control.alternatives || []).map(c => c.selector)];
  if (candidates.some(s => !s || s.catalog || s.index !== undefined)) throw new Error('CONTROL_SELECTOR_MUST_BE_UNIQUE');
  return { catalog, control };
}

// Only explicitly reviewed alternatives are eligible. Never retry a dispatched write.
async function resolveControl(page, action, locate) {
  if (!action.selector?.catalog) return { action, binding: null };
  const ref = action.selector, { catalog, control } = loadControl(ref);
  const url = page.url();
  if ((catalog.page.operator || 'equals') === 'equals' ? url !== catalog.page.url : !url.startsWith(catalog.page.url)) throw new Error('CONTROL_PAGE_MISMATCH');
  for (const landmark of catalog.page.landmarks || []) {
    const loc = locate(page, landmark);
    if (await loc.count() !== 1 || !(await loc.isVisible())) throw new Error('CONTROL_PAGE_STRUCTURE_CHANGED');
  }
  const candidates = [control.selector, ...(control.alternatives || []).filter(c => c.review?.reviewer && c.review?.reason).map(c => c.selector)];
  for (let i = 0; i < candidates.length; i++) {
    if (candidates[i]?.catalog) throw new Error('NESTED_CONTROL_REFERENCE_FORBIDDEN');
    const loc = locate(page, candidates[i]);
    const count = await loc.count();
    // Ambiguity is a hard failure, never hidden by selecting the first element.
    if (count > 1) throw new Error('CONTROL_AMBIGUOUS');
    if (count === 1 && await loc.isVisible()) {
      if (['click', 'fill', 'press', 'select-option', 'check', 'uncheck', 'upload'].includes(action.action) && !(await loc.isEnabled())) throw new Error('CONTROL_DISABLED');
      return { action: { ...action, selector: candidates[i] }, binding: { field: ref.field, catalog_revision: ref.revision, candidate_index: i, type: control.type } };
    }
  }
  throw new Error('CONTROL_NOT_AVAILABLE');
}

module.exports = { loadControl, resolveControl };
