'use strict';

// node scripts/benchmark-run-browser.js [path-to-pre-change-playwright-runner.js]
// Without a snapshot the control uses today's runner with per-case launches
// and the cross-case page cache disabled.
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const root = path.resolve(__dirname, '..');

function compare(snapshot) {
  const temp = path.join(root, '.test-workbench');
  fs.mkdirSync(temp, { recursive: true });
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
    /^(path|systemroot|windir|temp|tmp|home|userprofile|appdata|localappdata|playwright_browsers_path)$/i.test(key)));
  for (const mode of [snapshot ? 'snapshot' : 'per-case', 'shared']) {
    const dir = fs.mkdtempSync(path.join(temp, 'browser-bench-'));
    try {
      for (const name of ['tools', 'core']) fs.cpSync(path.join(root, name), path.join(dir, name), {
        recursive: true, filter: source => fs.statSync(source).isDirectory() || /\.(js|json|html|css)$/.test(source),
      });
      if (mode === 'snapshot') fs.copyFileSync(snapshot, path.join(dir, 'tools/playwright-runner.js'));
      fs.mkdirSync(path.join(dir, 'ops-tools'));
      fs.copyFileSync(path.join(root,'ops-tools/catalog.json'),path.join(dir,'ops-tools/catalog.json'));
      const result = spawnSync(process.execPath, [__filename, '--worker', mode], { cwd: dir, env, stdio: 'inherit' });
      if (result.error) throw result.error;
      assert.equal(result.status, 0, mode);
    } finally {
      if (path.dirname(dir) === temp && path.basename(dir).startsWith('browser-bench-'))
        fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
    }
  }
}

async function worker(mode) {
  const dir = process.cwd();
  assert.equal(path.dirname(dir), path.join(root, '.test-workbench'));
  assert.match(path.basename(dir), /^browser-bench-[a-zA-Z0-9]+$/);
  const local = name => require(path.join(dir, 'tools', name));
  const { writeDocument, sha256File } = local('common');
  const { chromium } = require('playwright');
  const launches = [];
  let startMs = 0, visits = 0, contexts = 0;
  const launch = chromium.launch.bind(chromium);
  chromium.launch = async options => {
    assert.equal(options.headless, true);
    const start = performance.now();
    const browser = await launch(options);
    startMs += performance.now() - start;
    launches.push(browser);
    const newContext = browser.newContext.bind(browser);
    browser.newContext = async opts => { contexts++; return newContext(opts); };
    return browser;
  };
  if (mode === 'per-case') {
    const owner = local('run-browser');
    owner.readonlyPageKey = () => undefined;
    const close = owner.closeContexts;
    owner.closeContexts = async contexts => {
      const list = Array.from(contexts);
      const browser = list[0]?.browser();
      await close(list);
      await browser?.close();
    };
  }
  const server = http.createServer((req, res) => {
    if (req.url === '/page') visits++;
    res.setHeader('Content-Type', 'text/html');
    res.end('<body><script>document.write(localStorage.used && !window.name ? "dirty" : "fresh");localStorage.used=window.name="used"</script></body>');
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    const baseURL = `http://127.0.0.1:${server.address().port}`;
    writeDocument('catalog.json', { systems: {} });
    process.env.HARNESS_PROJECT_CONFIG = path.join(dir, 'catalog.json');
    writeDocument('environments/loopback.json', { baseURL });
    const cases = Array.from({ length: 13 }, (_, i) => ({ case_id: `LOCAL-${i}`, title: `Check ${i}`,
      metadata: { reuse_readonly_page: i < 10 },
      steps: ['Navigate'], expected: 'Clean storage', actions: [
        { action: 'goto', url: `${baseURL}/page`, reuse_if_current: true },
        { action: 'expect-text', selector: 'body', text: 'fresh' },
      ] }));
    const ref = 'cases.json';
    writeDocument(ref, { cases });
    const task = local('test-task-state').createTestTask({ schema_version: 1, test_task_id: 'BROWSER-LOCAL',
      status: 'planned', title: 'Local browser benchmark', environment_ref: 'loopback',
      actors: { primary: { account_profile: 'anonymous' } }, selection: { mode: 'all', case_ids: [] },
      case_source: { kind: 'file', ref, revision: `sha256:${sha256File(ref)}` },
      execution_policy: { allowed: [], forbidden: [] }, data_refs: [] });
    const run = local('run-state').createRun({ taskFile: task.file });
    const { executeRun } = local('playwright-runner');
    const start = performance.now();
    const result = await executeRun({ runFile: run.file, deferNotification: true });
    const totalMs = Math.round(performance.now() - start);
    const passed = result.results.filter(item => item.outcome === 'PASS').length;
    console.log(JSON.stringify({ mode, passed, launches: launches.length, contexts, visits, startMs: Math.round(startMs), totalMs }));
    assert.equal(passed, cases.length, result.results.find(item => item.outcome !== 'PASS')?.error);
    assert.equal(contexts, mode === 'shared' ? 4 : cases.length);
    assert.equal(launches.length, mode === 'shared' ? 1 : cases.length);
    assert.equal(visits, contexts);
    assert.ok(launches.every(browser => !browser.isConnected()));
  } finally {
    server.closeAllConnections();
    server.close();
    await Promise.allSettled(launches.map(browser => browser.close()));
  }
}

if (process.argv[2] === '--worker') worker(process.argv[3]).catch(error => { console.error(error); process.exitCode = 1; });
else compare(process.argv[2]);
