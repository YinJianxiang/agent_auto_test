'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {
  ROOT,
  TASKS_ROOT,
  sha256File,
  redact,
} = require('../tools/common');
const { loadCaseSource, parseMarkdown } = require('../tools/case-source');
const {
  createTestTask,
  validateTestTask,
} = require('../tools/test-task-state');
const {
  createRun,
  startAttempt,
  updateCheckpoint,
  finishAttempt,
  completeRun,
  loadRun,
} = require('../tools/run-state');

function fixtureTask(id) {
  const ref = 'test/fixtures/cases.json';
  return {
    schema_version: 1,
    test_task_id: id,
    title: 'Contract task',
    status: 'planned',
    case_source: {
      kind: 'file',
      ref,
      revision: `sha256:${sha256File(path.join(ROOT, ref))}`,
    },
    selection: { mode: 'all', case_ids: [] },
    environment_ref: 'test-210',
    actors: { primary: { account_profile: 'anonymous' } },
    execution_policy: {
      default: 'read-only',
      allowed: [],
      forbidden: ['direct-db-write'],
    },
    data_refs: [],
  };
}

test('loads loose JSON case source and preserves stable revision', () => {
  const source = loadCaseSource('test/fixtures/cases.json');
  assert.equal(source.cases[0].case_id, 'contract_case_001');
  assert.match(source.revision, /^sha256:[a-f0-9]{64}$/);
});


test('parses Playwright action blocks from Markdown cases', () => {
  const source = `## md_case_001

### ??
Markdown case

### ??
1. ????

### ??
?? Demo

\`\`\`playwright
- action: goto
  url: data:text/html,<h1>Demo</h1>
- action: expect-text
  selector: body
  text: Demo
\`\`\`
`;
  const parsed = parseMarkdown(source, 'inline.md');
  assert.equal(parsed[0].case_id, 'md_case_001');
  assert.equal(parsed[0].actions.length, 2);
  assert.equal(parsed[0].actions[1].action, 'expect-text');
});

test('creates a task, run, append-only attempt, and completes run', () => {
  const task = fixtureTask(`TEST-CONTRACT-${Date.now()}`);
  assert.equal(validateTestTask(task, { resolveSource: true }).valid, true);
  const createdTask = createTestTask(task);
  const createdRun = createRun({ taskFile: createdTask.file, kind: 'initial' });
  const started = startAttempt(createdRun.file, { caseId: 'contract_case_001', capabilities: [] });
  updateCheckpoint(createdRun.file, {
    caseId: 'contract_case_001',
    attemptId: started.attempt.attempt_id,
    checkpoint: 'action_dispatched',
    stepIndex: 0,
  });
  finishAttempt(createdRun.file, {
    caseId: 'contract_case_001',
    attemptId: started.attempt.attempt_id,
    outcome: 'PASS',
    evidence: ['.test-workbench/evidence/example.png'],
  });
  completeRun(createdRun.file);
  const run = loadRun(createdRun.file);
  assert.equal(run.status, 'completed');
  assert.equal(run.results.contract_case_001.attempts.length, 1);
  assert.equal(run.results.contract_case_001.attempts[0].outcome, 'PASS');
});

test('rejects capabilities not granted by TestTask', () => {
  const task = fixtureTask(`TEST-AUTH-${Date.now()}`);
  const createdTask = createTestTask(task);
  const createdRun = createRun({ taskFile: createdTask.file, kind: 'initial' });
  assert.throws(
    () => startAttempt(createdRun.file, { caseId: 'contract_case_001', capabilities: ['ui-write'] }),
    /CAPABILITY_NOT_AUTHORIZED: ui-write/,
  );
});

test('redacts credential-shaped fields before output', () => {
  const value = redact({ username: 'demo', password: 'secret', nested: { token: 'abc' } });
  assert.deepEqual(value, { username: 'demo', password: '[REDACTED]', nested: { token: '[REDACTED]' } });
});

test('fetches TAPD story and converts description to Markdown', async () => {
  const http = require('node:http');
  const { fetchStory } = require('../tools/integrations/tapd');
  const server = http.createServer((req, res) => {
    assert.match(req.url, /workspace_id=123/);
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ data: [{ Story: { id: '11123123', name: '支付验收', description: '<p>提交订单</p><img src="/img.png" alt="截图">' } }] }));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  const previous = { base: process.env.TAPD_API_BASE_URL, token: process.env.TAPD_ACCESS_TOKEN };
  process.env.TAPD_API_BASE_URL = `http://127.0.0.1:${port}`;
  process.env.TAPD_ACCESS_TOKEN = 'test-token';
  try {
    const story = await fetchStory('123', '456');
    assert.equal(story.title, '支付验收');
    assert.match(story.content, /!\[截图\]\(https:\/\/www\.tapd\.cn\/img\.png\)/);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    if (previous.base === undefined) delete process.env.TAPD_API_BASE_URL; else process.env.TAPD_API_BASE_URL = previous.base;
    if (previous.token === undefined) delete process.env.TAPD_ACCESS_TOKEN; else process.env.TAPD_ACCESS_TOKEN = previous.token;
  }
});

test('formats a Feishu execution summary without leaking credentials', () => {
  const { formatAnalysisMessage } = require('../tools/integrations/feishu');
  const text = formatAnalysisMessage({
    analysis: { result: { summary: '执行完成', risks: ['风险1'], test_scope: ['主流程'] } },
    taskId: 'RUN-1',
    runResult: { results: [{ case_id: 'C-1', outcome: 'PASS' }] },
  });
  assert.match(text, /RUN-1/);
  assert.match(text, /C-1=PASS/);
  assert.doesNotMatch(text, /token|secret|password/i);
});

test('permits direct database write capability only when explicitly authorized', () => {
  const deniedTask = fixtureTask(`TEST-DB-WRITE-DENIED-${Date.now()}`);
  const deniedCreatedTask = createTestTask(deniedTask);
  const deniedRun = createRun({ taskFile: deniedCreatedTask.file, kind: 'initial' });
  assert.throws(
    () => startAttempt(deniedRun.file, { caseId: 'contract_case_001', capabilities: ['direct-db-write'] }),
    /CAPABILITY_NOT_AUTHORIZED: direct-db-write/,
  );

  const allowedTask = fixtureTask(`TEST-DB-WRITE-ALLOWED-${Date.now()}`);
  allowedTask.execution_policy.allowed.push('direct-db-write');
  allowedTask.execution_policy.forbidden = allowedTask.execution_policy.forbidden.filter((item) => item !== 'direct-db-write');
  const allowedCreatedTask = createTestTask(allowedTask);
  const allowedRun = createRun({ taskFile: allowedCreatedTask.file, kind: 'initial' });
  const started = startAttempt(allowedRun.file, { caseId: 'contract_case_001', capabilities: ['direct-db-write'] });
  assert.deepEqual(started.attempt.required_capabilities, ['direct-db-write']);
});
