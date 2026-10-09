'use strict';

const { randomUUID } = require('node:crypto');

function recentDateRanges(today, days = 14) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(today) || !Number.isInteger(days) || days < 1 || days > 31) throw new Error('INVALID_DATA_SEARCH_WINDOW');
  const base = new Date(`${today}T00:00:00Z`);
  if (!Number.isFinite(base.getTime()) || base.toISOString().slice(0, 10) !== today) throw new Error('INVALID_DATA_SEARCH_DATE');
  return Array.from({ length: days }, (_, i) => {
    const date = new Date(base.getTime() - i * 86400000).toISOString().slice(0, 10);
    return { startDate: date, endDate: date };
  });
}

function commonBookIds(tables) {
  if (!Array.isArray(tables) || tables.length !== 3 || tables.some((t) => !Array.isArray(t))) throw new Error('INVALID_REPORT_DATA_SHAPE');
  const sets = tables.map((rows) => new Set(rows.map((row) => {
    if (row?.bookId === undefined || row.bookId === null || !String(row.bookId).trim()) throw new Error('REPORT_ROW_MISSING_BOOK_ID');
    return String(row.bookId);
  })));
  return [...sets[0]].filter((id) => sets.every((set) => set.has(id))).sort();
}

async function discoverData(ranges, probe) {
  const attempts = [];
  for (const range of ranges) {
    // Exceptions (auth/network/schema) are errors, never interpreted as empty data.
    const tables = await probe(range);
    const ids = commonBookIds(tables);
    attempts.push({ ...range, counts: tables.map((rows) => rows.length), common_ids: ids.length });
    if (ids.length) return { status: 'ready', origin: 'existing', range, bookId: ids[0], attempts };
  }
  return { status: 'blocked', reason: 'NO_POSITIVE_TEST_DATA', attempts };
}

// A writer must implement idempotent cleanup by lease, including partial prepare.
// No SQL or arbitrary commands are accepted from case inputs.
async function withDataPrecondition({ ranges, probe, execute, writer, policy = {}, record = async () => {} }) {
  let data = await discoverData(ranges, probe);
  await record({ event: 'discovery', data });
  if (data.status === 'ready') return { data, result: await execute(data) };
  if (!writer) return { data: { ...data, preparation: 'NO_VERIFIED_WRITER' } };
  if (policy.environment !== 'test' || policy.allowWrite !== true || writer.verified !== true
    || typeof writer.prepare !== 'function' || typeof writer.cleanup !== 'function') {
    return { data: { ...data, preparation: 'WRITE_POLICY_OR_ADAPTER_NOT_VERIFIED' } };
  }
  const lease = randomUUID();
  await record({ event: 'prepare-intent', lease }); // Persist BEFORE any write.
  try {
    await writer.prepare({ lease, ranges });
    data = await discoverData(ranges, probe);
    if (data.status !== 'ready') return { data: { ...data, preparation: 'PREPARED_DATA_NOT_VISIBLE', lease } };
    data = { ...data, origin: 'prepared', lease };
    await record({ event: 'prepared-visible', data });
    return { data, result: await execute(data) };
  } finally {
    try { await writer.cleanup({ lease }); await record({ event: 'cleanup-complete', lease }); }
    catch (error) {
      await record({ event: 'cleanup-failed', lease });
      throw new Error(`DATA_CLEANUP_FAILED: ${lease}`, { cause: error });
    }
  }
}

module.exports = { recentDateRanges, commonBookIds, discoverData, withDataPrecondition };
