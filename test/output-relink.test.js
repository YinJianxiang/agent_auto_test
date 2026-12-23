'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { build } = require('../tools/output-relink');
const { scan, compare, hash } = require('../tools/output-snapshot');

function fixture(t, files) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'output-relink-'));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const root = path.join(tmp, 'old'), future = path.join(tmp, 'new');
  const stage = file => path.join(tmp, 'stage', path.relative(future, file));
  const map = new Map();
  for (const [name, [dest, bytes]] of Object.entries(files)) {
    const file = path.join(root, name), target = path.join(future, dest);
    map.set(name, target);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.mkdirSync(path.dirname(stage(target)), { recursive: true });
    fs.writeFileSync(file, bytes);
    fs.copyFileSync(file, stage(target));
  }
  return { root, map, stage, tree: scan(root), copy: name => stage(map.get(name)) };
}

test('relink uses final locations for files and directories, writing only changed copies', t => {
  const { root, map, stage, tree, copy } = fixture(t, {
    'a.htm': ['pages/a.htm', '\ufeff<img src="images/p.png?q#1"><a href="images/">图</a>\r\n'],
    'b.MARKDOWN': ['docs/sub/b.md', '[a](a.htm) [lost](gone)'],
    'images/p.png': ['assets/x y.png', Buffer.from([0, 1])],
    'stay.md': ['stay.md', '[remote](https://example.com) [self](stay.md)'],
    'skip.txt': ['skip.txt', '[lost](gone)'],
  });
  map.set('images', path.dirname(map.get('images/p.png')));
  fs.utimesSync(copy('stay.md'), 100, 100);
  const result = build(tree, map, root, stage);
  assert.deepEqual(result, {
    changes: [{ path: 'a.htm', sha256: hash(copy('a.htm')), changed: 2 },
      { path: 'b.MARKDOWN', sha256: hash(copy('b.MARKDOWN')), changed: 1 }],
    missing: [{ path: 'b.MARKDOWN', link: 'gone' }],
  });
  assert.equal(fs.readFileSync(copy('a.htm'), 'utf8'), '\ufeff<img src="../assets/x%20y.png?q#1"><a href="../assets">图</a>\r\n');
  assert.equal(fs.readFileSync(copy('b.MARKDOWN'), 'utf8'), '[a](../../pages/a.htm) [lost](gone)');
  assert.equal(fs.statSync(copy('stay.md')).mtimeMs, 100000);
  compare(tree, scan(root), true);
});

test('relink rejects a staging path pointing at the source', t => {
  const { tree, map, root } = fixture(t, { 'a.md': ['b.md', '[self](a.md)'] });
  assert.throws(() => build(tree, map, root, () => path.join(root, 'a.md')), /UNSAFE_RELINK_COPY/);
  compare(tree, scan(root), true);
});

test('relink skips oversized and invalid text, and bounds pathological Markdown parsing', t => {
  const { root, tree, map, stage, copy } = fixture(t, {
    'a.html': ['a.html', Buffer.from([255])],
    'b.md': ['b.md', '[self](b.md)'],
    'c.md': ['c.md', '['.repeat(100000) + '\n[x](gone)'],
    'd.md': ['sub/d.md', '[other](a.html)'],
  });
  fs.truncateSync(copy('b.md'), 33 * 1024 * 1024);
  const result = build(tree, map, root, stage);
  assert.deepEqual(result.missing, [{ path: 'a.html', reason: 'not-utf8-text' },
    { path: 'b.md', reason: 'too-large' }, { path: 'c.md', reason: 'rewrite-timeout' }]);
  assert.equal(fs.readFileSync(copy('d.md'), 'utf8'), '[other](../a.html)');
  compare(tree, scan(root), true);
});
