'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { recentDateRanges, discoverData, withDataPrecondition } = require('../tools/data-preconditions');
const rows = [[{ bookId: '1' }], [{ bookId: '1' }], [{ bookId: '1' }]];
const ranges = recentDateRanges('2026-09-28', 3);

test('automatically searches dates and requires a common positive sample across all reports', async () => {
  const result = await discoverData(ranges, async (r) => r.startDate === '2026-09-27' ? rows : [[], [], []]);
  assert.equal(result.range.startDate, '2026-09-27');
  assert.equal(result.attempts.length, 2);
  assert.equal((await discoverData(ranges, async () => [[{ bookId: '1' }], [], []])).status, 'blocked');
  assert.equal(recentDateRanges('2026-10-01', 2)[1].startDate, '2026-09-30');
  assert.throws(() => recentDateRanges('2026-02-30'), /INVALID/);
});

test('no data does not execute or invent a writer; API errors are not empty results', async () => {
  const result = await withDataPrecondition({ ranges, probe: async () => [[], [], []], execute: () => assert.fail('must not execute') });
  assert.equal(result.data.preparation, 'NO_VERIFIED_WRITER');
  await assert.rejects(discoverData(ranges, async () => { throw new Error('AUTH_FAILURE'); }), /AUTH_FAILURE/);
  await assert.rejects(discoverData(ranges, async () => [[], [], {}]), /INVALID_REPORT_DATA_SHAPE/);
});

test('prepare requires explicit test write policy, rechecks visibility and cleans on execution failure', async () => {
  let visible = false, cleaned = false;
  const events = [];
  const writer = { verified: true, prepare: async () => { visible = true; }, cleanup: async () => { cleaned = true; } };
  const input = { ranges, probe: async () => visible ? rows : [[], [], []], writer,
    execute: async () => { throw new Error('ASSERTION_FAILED'); }, record: async (e) => events.push(e.event) };
  assert.equal((await withDataPrecondition(input)).data.preparation, 'WRITE_POLICY_OR_ADAPTER_NOT_VERIFIED');
  assert.equal(visible, false);
  await assert.rejects(withDataPrecondition({ ...input, policy: { environment: 'test', allowWrite: true } }), /ASSERTION_FAILED/);
  assert.equal(cleaned, true);
  assert.deepEqual(events.slice(1), ['discovery', 'prepare-intent', 'prepared-visible', 'cleanup-complete']);
});

test('partial prepare and invisible data still clean; cleanup failure is explicit', async () => {
  let cleaned = 0;
  const base = { ranges, probe: async () => [[], [], []], execute: () => assert.fail('must not execute'), policy: { environment: 'test', allowWrite: true } };
  await assert.rejects(withDataPrecondition({ ...base, writer: { verified: true, prepare: async () => { throw new Error('PARTIAL'); }, cleanup: async () => { cleaned++; } } }), /PARTIAL/);
  assert.equal(cleaned, 1);
  const result = await withDataPrecondition({ ...base, writer: { verified: true, prepare: async () => {}, cleanup: async () => { cleaned++; } } });
  assert.equal(result.data.preparation, 'PREPARED_DATA_NOT_VISIBLE');
  await assert.rejects(withDataPrecondition({ ...base, writer: { verified: true, prepare: async () => {}, cleanup: async () => { throw new Error('DB'); } } }), /DATA_CLEANUP_FAILED/);
});
