'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { rewrite } = require('../tools/output-links');

test('HTML rewrites only genuine href/src attributes, preserving report text and URL suffixes', () => {
  const head = '\ufeff失败\r\n<!-- <img src="x"> --><script>const s = `<img src="x">`</script>';
  const input = `${head}<A title=' href="x"' data-href="x" HREF = '../a%20b&amp;c?i=1&amp;t=2#图'>失败</A><img src=/old/q>`;
  const files = new Map([['/old/a b&c', '/v2/图/# 1.png'], ['/old/q', '/v2/run/q']]);
  assert.deepEqual(rewrite(input, '/old/reports/r.html', '/v2/pages/all/r.html', p => files.get(p)), {
    text: `${head}<A title=' href="x"' data-href="x" HREF = '../../%E5%9B%BE/%23%201.png?i=1&amp;t=2#图'>失败</A><img src=../../run/q>`,
    changed: 2, missing: [],
  });
});

test('Markdown resolves Windows paths, file URLs, escaped destinations and references', () => {
  const input = ['![图](../a b(1).png "截图")', '[详情](<file:///D:/old/a%20b(1).png#1>)',
    '[证据](D:\\old\\a b(1).png)', '[图]: ../a\\ b\\(1\\).png', '<img src="../a b(1).png">'].join('\r\n');
  const result = rewrite(input, 'D:\\old\\doc\\r.md', 'D:\\new\\reports\\r.md', p => {
    assert.equal(p, 'D:\\old\\a b(1).png');
    return "D:\\new\\cases\\x (1)'.png";
  });
  const href = '../cases/x%20%281%29%27.png';
  assert.deepEqual(result, { text: [`![图](${href} "截图")`, `[详情](<${href}#1>)`, `[证据](${href})`,
    `[图]: ${href}`, `<img src="${href}">`].join('\r\n'), changed: 5, missing: [] });
});

test('unknown local paths are reported without rewriting, remote and code references are skipped', () => {
  const text = ['```html', '<a href="x">', '```', '`[a](x)`', '[1](https://x)', '[2](//host/x)',
    '[3](#x)', '[4](?x)', '<img src="data:image/png;base64,xxx">', '[5](mailto:a@b)',
    '[6](gone%20a#x)', '<img src="%ZZ">', '[7](./ok%20a)'].join('\n');
  const seen = [];
  assert.deepEqual(rewrite(text, '/old/r.md', '/new/r.md', p => {
    seen.push(p);
    return p === '/old/ok a' ? '/new/ok a' : null;
  }), { text, changed: 0, missing: ['gone%20a', '%ZZ'] });
  assert.deepEqual(seen, ['/old/gone a', '/old/ok a']);
});
