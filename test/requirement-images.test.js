'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { fetchTapdImages } = require('../tools/requirement-images');

test('image acquisition resolves TAPD signed URLs and rejects HTTP-success non-images', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tapd-images-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const urls = ['https://www.tapd.cn/tfl/captures/a.png', 'https://www.tapd.cn/tfl/captures/b.png'];
  let index = 0;
  const png = Buffer.alloc(24);
  Buffer.from([137,80,78,71,13,10,26,10]).copy(png);
  const result = await fetchTapdImages(urls.map(url => `![image](${url})`).join('\n'), '123', dir, {
    resolveImage: async (workspace, original) => { assert.equal(workspace, '123'); assert.ok(urls.includes(original)); return 'https://file.tapd.cn/signed?secret=temporary'; },
    fetchImpl: async () => new Response(index++ ? '0' : png, { headers: { 'content-type': 'image' } }),
  });
  assert.equal(result.images[0].status, 'fetched');
  assert.equal(result.images[1].status, 'failed');
  assert.match(result.images[1].error, /INVALID_IMAGE_CONTENT/);
  assert.equal(fs.existsSync(path.join(dir, 'image-2.png')), false);
  assert.equal(JSON.stringify(result).includes('temporary'), false);
});
