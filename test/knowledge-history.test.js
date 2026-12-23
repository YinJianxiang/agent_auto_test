'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');
const store = require('../tools/output-store');
const { history } = require('../tools/knowledge/history');
const { caseDesignRevision } = require('../tools/requirement-understanding');
const review = require('./helpers/first-generation-review');

function reviewed(title = '广点通客户端免费短剧看板小时导出') {
  const c = review({ case_id: 'PRIVATE-ID', title: title + ' PRIVATE-title', expected: 'PRIVATE-old-result',
    preconditions: ['PRIVATE-sample'], steps: ['PRIVATE-selector'], metadata: { design_status: 'reviewed',
      first_generation_review_required: true, first_generation_review_version: 2, rule_ids: ['PRIVATE-rule'] } });
  c.metadata.design_revision = caseDesignRevision(c);
  return c;
}

function setup(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'case-history-'));
  t.after(() => {
    assert.equal(path.dirname(root), path.resolve(os.tmpdir()));
    assert.match(path.basename(root), /^case-history-[a-zA-Z0-9]+$/);
    fs.rmSync(root, { recursive: true });
  });
  const config = path.join(root, '.test-workbench/local');
  fs.mkdirSync(config, { recursive: true });
  const item = { key: 'PRIVATE-key', category: 'requirement', directory: 'output/registered/PRIVATE' };
  fs.writeFileSync(path.join(config, 'output-registry.json'), JSON.stringify({ requirements: { item } }));
  function write(version, cases, directory = item.directory) {
    const dir = store.area(path.resolve(root, directory), 'cases', version);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'cases.json'), JSON.stringify({ cases }));
  }
  return { root, write, cache: path.join(config, 'history-methods-v1.json') };
}

test('history projects only approved vocabulary; cache does not leak identifiers, free text or old results', t => {
  const { root, write, cache } = setup(t);
  write('v002', [reviewed('字节管控')]);
  write('v010', [reviewed()]);
  write('v011', []);
  const rows = history(root);
  assert.equal(rows.length, 1);
  assert.deepEqual(rows[0].media, ['gdt']);
  assert.deepEqual(rows[0].lines, ['syhplay']);
  assert.equal(rows[0].module, 'dashboard');
  assert.equal(rows[0].version, 'v010');
  assert.match(rows[0].title, /小时/);
  assert.equal(rows[0].path, 'docs/case-templates/dashboard/scenario.md');
  const cached = fs.readFileSync(cache, 'utf8');
  assert.doesNotMatch(cached + JSON.stringify(rows), /PRIVATE|fixture|output[\\/]|\.test-workbench/);
  assert.deepEqual(history(root), rows);
  fs.writeFileSync(cache, cached.replace('小时', 'PRIVATE-cache-injection'));
  assert.doesNotMatch(JSON.stringify(history(root)), /PRIVATE/);
  write('v010', [reviewed('字节自动暂停')]);
  assert.equal(history(root)[0].module, 'control');
});

test('history ignores unregistered output, no fallback across unreviewed or stale nonempty versions', t => {
  const { root, write } = setup(t);
  write('v001', [reviewed()], 'output/unregistered');
  assert.deepEqual(history(root), []);
  write('v001', [reviewed()]);
  assert.equal(history(root).length, 1);
  const draft = reviewed(), stale = reviewed(), altered = reviewed(), incomplete = reviewed(), old = reviewed();
  draft.metadata.design_status = 'needs-confirmation';
  stale.steps[0] = 'changed';
  altered.metadata.first_generation_review.objective = 'changed';
  incomplete.metadata.first_generation_review.checks = [];
  incomplete.metadata.design_revision = caseDesignRevision(incomplete);
  delete old.metadata.first_generation_review;
  write('v002', [draft, stale, altered, incomplete, old, null]);
  assert.deepEqual(history(root), []);
});

test('all six template routes resolve; Markdown references stay relative and exist', t => {
  const { root, write } = setup(t);
  write('v001', ['管控','批创','看板','素材审核','资产导入','AI问数'].map(reviewed));
  const rows = history(root);
  assert.deepEqual(rows.map(x => x.module), ['control','batch-creation','dashboard','material','asset','ai']);
  for (const name of ['docs/case-templates/README.md', ...rows.map(x => x.path)]) {
    const file = path.resolve(store.ROOT, name), body = fs.readFileSync(file, 'utf8');
    const links = [...body.matchAll(/\]\(([^)]+)\)/g)];
    assert.ok(links.length >= 2);
    for (const [, ref] of links) {
      assert.doesNotMatch(ref, /^(?:[a-z]+:|[\\/])/i);
      assert.ok(fs.existsSync(path.resolve(path.dirname(file), ref)), `${name}: ${ref}`);
    }
  }
});
