'use strict';
const { hashDefinition } = require('./common');
const { assertReadOnlySql } = require('./database');
const text = v => typeof v === 'string' && !!v.trim();
const unique = rows => rows.every(x => x && text(x.id)) && new Set(rows.map(x => x.id)).size === rows.length;
const scalar = v => v === null || ['string', 'number', 'boolean'].includes(typeof v);
function contractIssues(c) {
  const issues = [];
  if (!c || !text(c.execution_target) || !Array.isArray(c.readers) || !c.readers.length
    || c.readers.some(r => !r || !text(r.id) || !text(r.route)) || !unique(c.readers)
    || !Array.isArray(c.queries) || !c.queries.length || !unique(c.queries)) return ['RUNTIME_READ_CONTRACT_REQUIRED'];
  for (const q of c.queries) {
    try {
      if (!text(q.id) || !c.readers.some(r => r.id === q.reader) || !Array.isArray(q.params) || !q.params.every(scalar)
        || !Array.isArray(q.key_columns) || !q.key_columns.length || !q.key_columns.every(text)
        || new Set(q.key_columns).size !== q.key_columns.length || !Array.isArray(q.expected_rows)
        || q.expected_rows.some(row => !row || q.key_columns.some(k => !Object.hasOwn(row, k)) || !Object.values(row).every(scalar))) throw Error();
      assertReadOnlySql(q.sql);
      const keys = q.expected_rows.map(row => hashDefinition(q.key_columns.map(k => row[k])));
      if (new Set(keys).size !== keys.length) throw Error();
    } catch { issues.push('RUNTIME_READ_QUERY_INVALID:' + q?.id); }
  }
  for (const r of c.readers) if (!c.queries.some(q => q?.reader === r.id)) issues.push('RUNTIME_READ_QUERY_REQUIRED:' + r.id);
  return issues;
}
// The caller validates local source hashes and lifetime. This checks actual executor
// identity, effective reader bindings, exact SQL/parameters and complete result sets.
function verifyRuntimeReadiness(contract, proof) {
  const errors = contractIssues(contract);
  if (errors.length) throw Error(errors.join(';'));
  const fail = reason => { throw Error('RUNTIME_READ_NOT_READY:' + reason); };
  const runtime = proof.runtime_readiness;
  const observed = new Set((proof.source_evidence || []).map(x => x.sha256));
  const evidence = refs => Array.isArray(refs) && refs.length > 0 && refs.every(x => observed.has(x));
  if (!runtime) fail('effective executor read evidence missing');
  if (runtime.execution_target !== contract.execution_target || !evidence(runtime.executor_evidence)) fail('executor identity unverified');
  if (!Array.isArray(runtime.readers) || runtime.readers.length !== contract.readers.length || !unique(runtime.readers)) fail('effective reader bindings missing');
  for (const reader of contract.readers) {
    const r = runtime.readers.find(x => x.id === reader.id);
    if (!r || r.route !== reader.route || r.execution_target !== contract.execution_target
      || r.basis !== 'effective-runtime' || !text(r.connection?.host) || !Number.isInteger(r.connection?.port)
      || r.connection.port < 1 || !text(r.connection?.database) || !evidence(r.source_evidence)) fail('effective connection unverified:' + reader.id);
    if (Object.keys(r.connection).some(k => !['host', 'port', 'database'].includes(k))) fail('connection must contain only host, port and database');
  }
  if (!Array.isArray(runtime.queries) || runtime.queries.length !== contract.queries.length || !unique(runtime.queries)) fail('query results missing');
  for (const query of contract.queries) {
    const result = runtime.queries.find(x => x.id === query.id), reader = runtime.readers.find(x => x.id === query.reader);
    if (!result || result.reader !== query.reader || result.query_revision !== hashDefinition(query)
      || result.connection_revision !== hashDefinition(reader.connection) || !evidence(result.source_evidence)
      || !Array.isArray(result.rows)) fail('query provenance missing:' + query.id);
    // Only declared columns participate; identities retain their type to avoid unsafe BIGINT coercion.
    const columns = [...new Set(query.expected_rows.flatMap(row => Object.keys(row)))].sort();
    const normalized = rows => rows.map(row => {
      if (!row || columns.some(k => !Object.hasOwn(row, k))) fail('query columns missing:' + query.id);
      return hashDefinition(columns.map(k => row[k]));
    }).sort();
    if (hashDefinition(normalized(result.rows)) !== hashDefinition(normalized(query.expected_rows))) fail('query result mismatch:' + query.id);
  }
  return { status: 'ready', execution_target: runtime.execution_target, readers: runtime.readers.map(r => r.id), queries: runtime.queries.map(q => q.id) };
}
module.exports = { contractIssues, verifyRuntimeReadiness };
