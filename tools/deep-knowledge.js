'use strict';

const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { ROOT, readDocument, readText, hashDefinition } = require('./common');

function revision(directory) {
  try { return execFileSync('git', ['-C', directory, 'rev-parse', 'HEAD'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 5000 }).trim(); }
  catch { return null; }
}

// Consume the existing .harness registry directly. Never execute knowledge prose.
function loadDeepKnowledge(registryRef, input = {}, options = {}) {
  if (!registryRef) return null;
  const file = path.resolve(ROOT, registryRef);
  const registry = readDocument(file);
  const resolve = (ref) => path.resolve(path.dirname(file), ref);
  const modules = registry.modules || [];
  const byId = new Map(modules.map((m) => [m.id, m]));
  if (!registry.entry || byId.size !== modules.length) throw new Error('INVALID_DEEP_KNOWLEDGE_REGISTRY');
  const text = String(input.text || '');
  const signal = `${(input.changedFiles || []).join('\n')}\n${text}`.replaceAll('\\', '/');
  const ranked = modules.map((m) => {
    const keywords = (m.keywords || []).filter((word) => text.toLowerCase().includes(word.toLowerCase()));
    const paths = (m.pathPatterns || []).filter((pattern) => new RegExp(pattern, 'i').test(signal));
    return { id: m.id, score: keywords.length * 2 + paths.length * 3, matched_keywords: keywords, matched_paths: paths };
  }).filter((m) => m.score > 0).sort((a, b) => b.score - a.score || a.id.localeCompare(b.id));
  const limit = registry.loadPolicy?.maxPrimaryModules ?? 3;
  if (!Number.isInteger(limit) || limit < 1) throw new Error('INVALID_DEEP_KNOWLEDGE_MODULE_LIMIT');
  const primary = ranked.slice(0, limit);
  const selected = new Set(primary.map((m) => m.id));
  for (const id of selected) {
    for (const dependency of byId.get(id).dependencies || []) {
      if (!byId.has(dependency)) throw new Error(`UNKNOWN_KNOWLEDGE_DEPENDENCY: ${dependency}`);
      selected.add(dependency);
    }
  }
  const warnings = [];
  if (!selected.size) warnings.push('NO_MODULE_MATCH: only the comprehensive index was loaded');
  const getRevision = options.revision || revision;
  const read = (id, ref) => {
    const full = resolve(ref);
    const content = readText(full); // Explicitly configured missing files fail; no silent fallback.
    return { id, file: full, revision: hashDefinition(content), content };
  };
  const documents = [read('entry', registry.entry)];
  const selectedModules = [];
  for (const id of selected) {
    const m = byId.get(id);
    const source = resolve(m.source);
    const actual = getRevision(source);
    const status = !actual ? 'unavailable' : actual === m.sourceSha ? 'match' : 'mismatch';
    if (status !== 'match') warnings.push(`${id}: snapshot source SHA ${status}`);
    documents.push(read(id, m.skill));
    selectedModules.push({ id, selection: primary.some((p) => p.id === id) ? 'primary' : 'dependency',
      ...(ranked.find((r) => r.id === id) || {}), source, expected_source_sha: m.sourceSha,
      actual_source_sha: actual, source_sha_status: status });
  }
  return { registry: file, registry_revision: hashDefinition(registry), project: registry.project,
    precedence: 'current requirement and verified current source override knowledge',
    version_scope: 'SHA checks cover registry source snapshots, not deployed code or working repositories',
    documents, selected_modules: selectedModules, warnings };
}

function passagesFor(context, text) {
  if (!context) return [];
  const tokens = [...new Set(String(text).match(/[a-zA-Z][a-zA-Z0-9_-]+|[\u4e00-\u9fff]{2,}/g) || [])];
  const terms = [...new Set(tokens.flatMap((t) => /^[\u4e00-\u9fff]+$/.test(t) && t.length > 2
    ? Array.from({ length: t.length - 1 }, (_, i) => t.slice(i, i + 2)) : [t]))];
  return context.documents.flatMap((doc) => {
    let heading = '';
    return doc.content.split(/\r?\n/).flatMap((line, index) => {
      if (/^#{1,6} /.test(line)) heading = line.replace(/^#+\s*/, '');
      if (!line.trim() || /^#|^---|^name:|^description:/.test(line)) return [];
      const matches = terms.filter((term) => /^[a-zA-Z]/.test(term)
        ? new RegExp(`\\b${term}\\b`, 'i').test(line) : line.includes(term));
      return matches.length ? [{ file: doc.file, document_id: doc.id, revision: doc.revision,
        line: index + 1, heading, excerpt: line, matched_terms: matches, role: 'background-not-acceptance' }] : [];
    });
  });
}

module.exports = { loadDeepKnowledge, passagesFor };
