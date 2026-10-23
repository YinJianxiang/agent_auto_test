'use strict';
const http = require('node:http');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const path = require('node:path');
const os = require('node:os');

async function startMockMcp() {
  const calls = [];
  const server = http.createServer(async (req, res) => {
    if (req.method !== 'POST') { res.writeHead(405).end(); return; }
    let raw = ''; for await (const chunk of req) raw += chunk;
    const message = JSON.parse(raw); calls.push(message);
    if (message.id === undefined) { res.writeHead(202).end(); return; }
    let result;
    if (message.method === 'initialize') result = { protocolVersion: message.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'local-document-fixture', version: '1.0.0' } };
    else if (message.method === 'tools/list') result = { tools: [{ name: 'get_document_content', inputSchema: { type: 'object', properties: { nodeId: { type: 'string' }, format: { type: 'string' } } } }] };
    else if (message.method === 'tools/call') result = { content: [{ type: 'text', text: JSON.stringify({ title: 'Portable document fixture', markdown: '# Portable document\n\n| Rule | Expected |\n| --- | --- |\n| status | enabled |' }) }] };
    else { res.writeHead(400).end(); return; }
    res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ jsonrpc: '2.0', id: message.id, result }));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  return { server, calls, url: `http://127.0.0.1:${server.address().port}/mcp` };
}

// Relative imports are resolved from the extracted release, regardless of cwd.
async function smoke() {
  const { fetchRequirementDocument } = require('../tools/requirement-document');
  const mock = await startMockMcp();
  try {
    const result = await fetchRequirementDocument('https://alidocs.dingtalk.com/i/nodes/portableFixture', { env: { DINGTALK_MCP_URL: mock.url } });
    assert.equal(result.status, 'READY_FOR_CODEX');
    assert.match(result.requirement_documents[0].content, /\| Rule \| Expected \|/);
    assert.equal(result.requirement_documents[0].meta.sha256.length, 64);
    assert.equal(result.analysis_readiness.status, 'NEEDS_REVIEW');
    assert.ok(result.review_items.some(item => item.kind === 'table-row'));
    const call = mock.calls.find(c => c.method === 'tools/call');
    assert.equal(call.params.name, 'get_document_content');
    assert.equal(call.params.arguments.nodeId, 'portableFixture');
    const cli = await new Promise((resolve, reject) => {
      const child = spawn(process.execPath, [path.resolve(__dirname, '../tools/requirement-cli.js'), 'fetch', '--url', 'https://alidocs.dingtalk.com/i/nodes/portableFixture'], {
        cwd: os.tmpdir(), env: { ...process.env, DINGTALK_MCP_URL: mock.url }, stdio: ['ignore', 'pipe', 'pipe'],
      });
      let stdout = ''; child.stdout.on('data', chunk => { stdout += chunk; }); child.stderr.resume();
      child.once('error', reject); child.once('exit', code => resolve({ code, stdout }));
    });
    assert.equal(cli.code, 0); assert.equal(JSON.parse(cli.stdout).status, 'READY_FOR_CODEX');
    console.log(JSON.stringify({ status: 'PASS', provider: 'local-mock-mcp', cli: 'PASS', cwd: 'outside-release', external_project_required: false }));
  } finally { mock.server.closeAllConnections(); await new Promise(resolve => mock.server.close(resolve)); }
}

if (require.main === module) smoke().catch(() => { console.error('Portable document smoke failed'); process.exitCode = 1; });
module.exports = { startMockMcp };
