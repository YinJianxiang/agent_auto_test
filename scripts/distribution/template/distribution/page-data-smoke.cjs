'use strict';

// Local synthetic service only. Never contacts configured business websites.
const fs = require('node:fs'), path = require('node:path'), http = require('node:http'), assert = require('node:assert/strict');
const root = fs.existsSync(path.join(__dirname, '../tools/common.js')) ? path.resolve(__dirname, '..') : path.resolve(__dirname, '../../../..');
const { ROOT, writeDocument, readDocument, sha256File } = require(path.join(root, 'tools/common'));
const { createTestTask } = require(path.join(root, 'tools/test-task-state'));
const { createRun } = require(path.join(root, 'tools/run-state'));
const { executeRun } = require(path.join(root, 'tools/playwright-runner'));
const { writeRunReport } = require(path.join(root, 'tools/run-report'));

async function main() {
  const stamp = `${Date.now()}-${process.pid}`, dir = path.join(ROOT, '.test-workbench/page-data-smoke', stamp);
  fs.mkdirSync(dir, { recursive: true });
  const records = new Map([['existing', { owner: { run_id: 'business' } }]]);
  let sequence = 0, creates = 0, deletes = 0;
  const server = http.createServer(async (req, res) => {
    res.setHeader('content-type', 'application/json');
    try {
      if (req.url === '/') {
        res.setHeader('content-type', 'text/html');
        res.end('<h1>Local project</h1><input data-testid="budget"><input type="file" data-testid="file"><span id="state">creating</span><script>setTimeout(()=>document.querySelector("#state").textContent="ready",1500)</script>'); return;
      }
      if (req.url === '/batches' && req.method === 'POST') {
        let body = ''; for await (const chunk of req) body += chunk;
        const data = JSON.parse(body), id = `batch-${++sequence}`;
        records.set(id, { owner: data.owner }); creates++; res.writeHead(201); res.end(JSON.stringify({ id })); return;
      }
      const id = decodeURIComponent(req.url.slice('/batches/'.length));
      if (!req.url.startsWith('/batches/') || !records.has(id)) { res.writeHead(404); res.end('{}'); return; }
      if (req.method === 'DELETE') { records.delete(id); deletes++; res.end('{}'); return; }
      res.end(JSON.stringify(records.get(id)));
    } catch { res.writeHead(500); res.end('{}'); }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${server.address().port}`;
  const prior = process.env.PLAYWRIGHT_ENV_FILE;
  try {
    const adapter = path.join(dir, 'adapter.cjs');
    fs.writeFileSync(adapter, `const base=${JSON.stringify(url)}; module.exports={inspect:async({resource})=>{const r=await fetch(base+'/batches/'+encodeURIComponent(resource.id));if(r.status===404)return{exists:false};if(!r.ok)throw Error('INSPECT');return{exists:true,owner:(await r.json()).owner}},remove:async({resource,owner,environment})=>{if(environment.simulateDeleteFailure)throw Error('SIMULATED_DELETE_FAILURE');const r=await fetch(base+'/batches/'+encodeURIComponent(resource.id));if(!r.ok)throw Error('READ');const data=await r.json();if(Object.keys(owner).some(k=>data.owner[k]!==owner[k]))throw Error('OWNER');const d=await fetch(base+'/batches/'+encodeURIComponent(resource.id),{method:'DELETE'});if(!d.ok)throw Error('DELETE')}};`);
    const controls = path.join(dir, 'controls.json');
    writeDocument(controls, { schema_version: 1, page: { url: url + '/', landmarks: [{ role: 'heading', name: 'Local project', exact: true }] }, controls: { budget: { type: 'number', selector: { testid: 'budget' } } } });
    const upload = path.join(dir, 'upload.txt'); fs.writeFileSync(upload, 'local synthetic upload');
    const results = [];
    for (const mode of ['pass', 'assertion-failure', 'preserve', 'cleanup-failure']) {
      const environment = path.join(dir, `environment-${mode}.json`);
      writeDocument(environment, { baseURL: url, simulateDeleteFailure: mode === 'cleanup-failure', business_resources: { environment: 'test', mode: mode === 'preserve' ? 'preserve' : 'cleanup', kinds: ['batch'], adapter_file: path.relative(ROOT, adapter), adapter_revision: `sha256:${sha256File(adapter)}` } });
      process.env.PLAYWRIGHT_ENV_FILE = environment;
      const file = path.join(dir, `cases-${mode}.json`);
      writeDocument(file, { metadata: { scope: 'Local synthetic service only; not business acceptance' }, cases: [{ case_id: 'LOCAL', title: 'Page and owned data lifecycle', steps: ['configure', 'create', 'check', 'cleanup'], expected: 'budget 300 and owned resource lifecycle', actions: [
        { action: 'goto', url: url + '/' },
        { action: 'fill', selector: { catalog: path.relative(ROOT, controls), revision: `sha256:${sha256File(controls)}`, field: 'budget' }, value: '300' },
        { action: 'upload', selector: { testid: 'file' }, files: [path.relative(ROOT, upload)] },
        { action: 'api-request', method: 'POST', url: url + '/batches', json: { owner: { run_id: '${RESULT:__resource_owner.run_id}', case_id: '${RESULT:__resource_owner.case_id}', attempt_id: '${RESULT:__resource_owner.attempt_id}' } }, created_resource: { kind: 'batch', id_path: 'id' }, expect: { status: 201 } },
        { action: 'wait-for-state', selector: '#state', success: ['ready'], pending: ['creating'], failure: ['failed'], timeout: 5000, interval_ms: 100 },
        { action: 'expect-value', selector: { testid: 'budget' }, value: mode === 'assertion-failure' ? '999' : '300' },
      ] }] });
      const task = createTestTask({ schema_version: 1, test_task_id: `RELIABILITY-${stamp}-${mode}`, title: 'Local reliability smoke', status: 'planned', case_source: { kind: 'file', ref: path.relative(ROOT, file), revision: `sha256:${sha256File(file)}` }, selection: { mode: 'all' }, environment_ref: 'local-reliability', actors: { primary: { account_profile: 'local-anonymous' } }, execution_policy: { allowed: ['ui-write', 'api-write', 'file-read'], forbidden: [] }, data_refs: [] });
      const run = createRun({ taskFile: task.file });
      const dry = await executeRun({ runFile: run.file, dryRun: true }); assert.equal(dry.results[0].executable, true);
      const result = await executeRun({ runFile: run.file });
      const report = writeRunReport(run.file), attempt = readDocument(run.file).results.LOCAL.attempts.at(-1);
      assert.equal(attempt.outcome, mode === 'assertion-failure' ? 'FAIL' : mode === 'cleanup-failure' ? 'ERROR' : 'PASS');
      assert.equal(attempt.actual.business_resources.status, mode === 'preserve' ? 'preserved' : mode === 'cleanup-failure' ? 'cleanup-failed' : 'cleaned');
      assert.ok(attempt.evidence.some(ref => ref.endsWith('.resources.json')));
      assert.equal(records.has(attempt.actual.business_resources.resources[0].id), ['preserve', 'cleanup-failure'].includes(mode));
      if (mode === 'cleanup-failure') {
        assert.equal(result.summary.outcome, 'ERROR');
        assert.match(fs.readFileSync(report, 'utf8'), /清理失败/);
        const config = readDocument(environment); config.simulateDeleteFailure = false; writeDocument(environment, config);
        const recovered = await require(path.join(root, 'tools/resource-cli')).main(['recover', run.file, attempt.actual.business_resources.file]);
        assert.equal(recovered.status, 'cleaned');
        assert.equal(records.has(attempt.actual.business_resources.resources[0].id), false);
        assert.equal(readDocument(run.file).results.LOCAL.attempts.at(-1).outcome, 'ERROR');
      }
      assert.ok(records.has('existing')); assert.equal(result.results.length, 1);
      results.push({ mode, outcome: attempt.outcome, cleanup: attempt.actual.business_resources.status, run_file: run.file, report_file: report });
    }
    assert.equal(creates, 4); assert.equal(deletes, 3);
    const summary = { status: 'PASS', actual_browser: true, synthetic_only: true, creates, deletes, existing_record_untouched: records.has('existing'), results };
    const output = path.join(dir, 'verification.json'); writeDocument(output, summary);
    console.log(JSON.stringify({ ...summary, verification_file: output }));
  } finally {
    if (prior === undefined) delete process.env.PLAYWRIGHT_ENV_FILE; else process.env.PLAYWRIGHT_ENV_FILE = prior;
    await new Promise(resolve => server.close(resolve));
  }
}
main().catch(error => { console.error(error.code || error.message); process.exitCode = 1; });
