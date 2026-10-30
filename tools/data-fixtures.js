'use strict';

const path = require('node:path');
const fs = require('node:fs');
const { randomUUID } = require('node:crypto');
const mysql = require('mysql2/promise');
const { readDocument, writeDocument, hashDefinition } = require('./common');
const { mysqlConnectionOptions, assertReadOnlySql } = require('./database');
const quality = require('./fixture-quality');

const identifier = (value) => typeof value === 'string' && /^[A-Za-z_][A-Za-z0-9_]*$/.test(value);
const quote = (value) => { if (!identifier(value)) throw new Error('FIXTURE_INVALID_IDENTIFIER'); return `\`${value}\``; };
const capabilities = ['test-data-create', 'direct-db-write', 'db-read'];

function fixtureDefinitionIssues(fixtures) {
  if (!Array.isArray(fixtures)) return ['data_fixtures must be an array'];
  const issues = [], ids = new Set();
  for (const f of fixtures) {
    if (!f || !identifier(f.id) || ['__proto__', 'constructor', 'prototype'].includes(f.id) || ids.has(f.id)) issues.push('fixture id must be unique and safe');
    ids.add(f?.id);
    if (!identifier(f?.table)) issues.push('fixture table must be a logical identifier');
    if (f?.generated_id !== undefined && !identifier(f.generated_id)) issues.push('generated_id must be a column identifier');
    if (!Array.isArray(f?.rows) || !f.rows.length || f.rows.length > 1000) issues.push('fixture requires 1..1000 rows');
    for (const row of Array.isArray(f?.rows) ? f.rows : []) {
      if (!row || Array.isArray(row) || typeof row !== 'object' || !Object.keys(row).length) { issues.push('fixture row must be a nonempty mapping'); continue; }
      if (f.generated_id && Object.hasOwn(row, f.generated_id)) issues.push('generated_id cannot also be supplied in rows');
      for (const [column, value] of Object.entries(row)) {
        if (!identifier(column)) issues.push('invalid fixture column');
        if (value !== null && !['string', 'number', 'boolean'].includes(typeof value)) issues.push('fixture cells must be scalar values');
        if (typeof value === 'number' && !Number.isFinite(value)) issues.push('fixture number must be finite');
      }
    }
    if (f?.checks !== undefined && !Array.isArray(f.checks)) issues.push('fixture checks must be an array');
    for (const check of Array.isArray(f?.checks) ? f.checks : []) {
      try { assertReadOnlySql(check.sql); } catch { issues.push('fixture check must be read-only SQL'); }
      if (!Array.isArray(check.params || [])) issues.push('fixture check params must be an array');
      if (!Number.isInteger(check.rowCount) || check.rowCount < 0) issues.push('fixture check requires nonnegative rowCount');
    }
  }
  return [...new Set(issues)];
}

function fixturePlan(task, environment) {
  const fixtures = task.data_fixtures || [];
  const issues = fixtureDefinitionIssues(fixtures);
  if (issues.length) throw new Error(`INVALID_DATA_FIXTURES: ${issues.join('; ')}`);
  if (!fixtures.length) return null;
  for (const cap of capabilities) {
    if (!task.execution_policy?.allowed?.includes(cap) || task.execution_policy?.forbidden?.includes(cap)) throw new Error(`FIXTURE_CAPABILITY_NOT_AUTHORIZED: ${cap}`);
  }
  const policy = environment.fixture_policy;
  if (environment.database_mode !== 'read-write' || policy?.enabled !== true || policy.environment !== 'test') throw new Error('FIXTURE_TEST_ENVIRONMENT_REQUIRED');
  const connection = mysqlConnectionOptions(environment);
  // Connection URLs can carry driver options. Require explicit connection fields.
  if (typeof connection === 'string') throw new Error('FIXTURE_EXPLICIT_DATABASE_CONFIG_REQUIRED');
  const target = { host: connection.host, port: connection.port, database: connection.database };
  if (!policy.target || Object.keys(target).some((k) => String(target[k]) !== String(policy.target[k]))) throw new Error('FIXTURE_DATABASE_TARGET_MISMATCH');
  const tables = fixtures.map((f) => {
    const allowed = policy.tables?.[f.table];
    if (!allowed || !identifier(allowed.name) || !identifier(allowed.lease_column)) throw new Error(`FIXTURE_TABLE_NOT_ALLOWED: ${f.table}`);
    if (policy.require_business_quality === true && allowed.quality !== 'business-like') throw new Error('FIXTURE_QUALITY_BUSINESS_CONTRACT_REQUIRED');
    quality.validateQuality(f, allowed, policy);
    if (f.rows.some((row) => Object.hasOwn(row, allowed.lease_column))) throw new Error('FIXTURE_LEASE_COLUMN_RESERVED');
    if (f.generated_id === allowed.lease_column) throw new Error('FIXTURE_GENERATED_ID_CANNOT_BE_LEASE');
    if (allowed.tenant_column !== undefined) {
      if (!identifier(allowed.tenant_column) || allowed.tenant_value === undefined || allowed.tenant_value === null
        || allowed.tenant_column === allowed.lease_column || f.rows.some(row => (!f.baseline || Object.hasOwn(row, allowed.tenant_column))
          && row[allowed.tenant_column] !== allowed.tenant_value)) throw new Error('FIXTURE_TENANT_MISMATCH');
    }
    return { id: f.id, table: allowed.name, lease_column: allowed.lease_column };
  });
  const readiness_mode = quality.readinessMode(policy);
  const skipped_reader_checks = readiness_mode === 'direct-database' ? fixtures.flatMap(f => (f.checks || []).filter(c => c.reader !== undefined).map(c => ({fixture_id:f.id,reader:c.reader}))) : [];
  return { connection, target, tables, fixtures, policy, readiness_mode, skipped_reader_checks, definition_hash: hashDefinition(fixtures), target_hash: hashDefinition(target) };
}

function expand(value, values) {
  if (typeof value !== 'string') return value;
  const get = (key) => {
    const result = key.split('.').reduce((v, k) => v && Object.hasOwn(v, k) ? v[k] : undefined, values);
    if (result === undefined || (result !== null && typeof result === 'object')) throw new Error(`FIXTURE_REFERENCE_NOT_FOUND: ${key}`);
    return result;
  };
  const exact = value.match(/^\$\{FIXTURE:([^}]+)}$/);
  if (exact) return get(exact[1]);
  return value.replace(/\$\{FIXTURE:([^}]+)}/g, (_, key) => String(get(key)));
}

async function ensureTransactional(connection, plan) {
  const [database] = await connection.query('SELECT DATABASE() AS current_database');
  if (database[0]?.current_database !== plan.target.database) throw new Error('FIXTURE_CONNECTED_DATABASE_MISMATCH');
  for (const table of plan.tables) {
    const [rows] = await connection.query('SELECT ENGINE AS engine FROM information_schema.TABLES WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ?', [plan.target.database, table.table]);
    if (rows.length !== 1 || String(rows[0].engine).toLowerCase() !== 'innodb') throw new Error('FIXTURE_REQUIRES_EXISTING_INNODB_TABLE');
    const [columns] = await connection.query('SELECT DATA_TYPE AS data_type, CHARACTER_MAXIMUM_LENGTH AS max_length FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ? AND COLUMN_NAME = ?', [plan.target.database, table.table, table.lease_column]);
    if (columns.length !== 1 || !['varchar', 'char'].includes(columns[0].data_type) || Number(columns[0].max_length) < 36) throw new Error('FIXTURE_LEASE_COLUMN_REQUIRES_36_CHAR_CAPACITY');
  }
}

async function cleanLease(plan, lease, connect) {
  const connection = await connect(plan.connection);
  try {
    await ensureTransactional(connection, plan);
    await connection.beginTransaction();
    for (const table of [...plan.tables].reverse()) {
      await connection.query(`DELETE FROM ${quote(table.table)} WHERE ${quote(table.lease_column)} = ?`, [lease]);
      const [remaining] = await connection.query(`SELECT COUNT(*) AS count FROM ${quote(table.table)} WHERE ${quote(table.lease_column)} = ?`, [lease]);
      if (Number(remaining[0]?.count) !== 0) throw new Error('FIXTURE_CLEANUP_VERIFICATION_FAILED');
    }
    await connection.commit();
  } catch (error) { await connection.rollback().catch(() => {}); throw error; }
  finally { await connection.end(); }
}

async function executeFixtureLifecycle({ task, environment, manifestDirectory, runId, execute, connect = mysql.createConnection }) {
  const plan = fixturePlan(task, environment);
  if (!plan) return { result: await execute({}), fixture: null };
  const lease = randomUUID();
  const file = path.join(manifestDirectory, `${lease}.json`);
  const manifest = { schema_version: 1, run_id: runId, task_id: task.test_task_id, lease,
    definition_hash: plan.definition_hash, target_hash: plan.target_hash, tables: plan.tables,
    policy_hash: hashDefinition(plan.policy), data_snapshot: {}, cleanup: { status: 'pending' },
    readiness_mode: plan.readiness_mode, skipped_reader_checks: plan.skipped_reader_checks,
    status: 'intent', created_at: new Date().toISOString() };
  const save = (status) => { manifest.status = status; manifest.updated_at = new Date().toISOString(); writeDocument(file, manifest); };
  save('intent');
  const exports = Object.create(null), values = { lease, fixtures: exports };
  let primaryError, result;
  try {
    const connection = await connect(plan.connection);
    try {
      await ensureTransactional(connection, plan);
      await connection.beginTransaction();
      for (let index = 0; index < plan.fixtures.length; index++) {
        const fixture = plan.fixtures[index], mapping = plan.tables[index];
        const tablePolicy = plan.policy.tables[fixture.table];
        const baseline = await quality.loadBaseline(connection, fixture, tablePolicy);
        const owned = [];
        manifest.data_snapshot[fixture.id] = {
          quality: tablePolicy.quality || 'synthetic',
          baseline: fixture.baseline ? { where: fixture.baseline.where, copied_values: baseline } : null,
          overrides: fixture.rows, rows: owned,
          constraints: tablePolicy.constraints || {}, references: tablePolicy.references || [],
          tenant: tablePolicy.tenant_column ? { column: tablePolicy.tenant_column, value: tablePolicy.tenant_value } : null,
          checks: [], writer_verified: false,
        };
        exports[fixture.id] = { rows: owned, lease };
        for (let rowIndex = 0; rowIndex < fixture.rows.length; rowIndex++) {
          values.row = `${lease}-${fixture.id}-${rowIndex}`;
          const row = { ...baseline, ...Object.fromEntries(Object.entries(fixture.rows[rowIndex]).map(([k, v]) => [k, expand(v, values)])) };
          if (tablePolicy.tenant_column && row[tablePolicy.tenant_column] !== tablePolicy.tenant_value) throw new Error('FIXTURE_TENANT_MISMATCH');
          await quality.verifyRow(connection, row, tablePolicy, fixture.generated_id);
          row[mapping.lease_column] = lease;
          const cols = Object.keys(row);
          const [inserted] = await connection.query(`INSERT INTO ${quote(mapping.table)} (${cols.map(quote).join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`, Object.values(row));
          if (fixture.generated_id) {
            const generated = inserted?.insertId;
            if (!/^[1-9]\d*$/.test(String(generated)) || (typeof generated === 'number' && !Number.isSafeInteger(generated))) throw new Error('FIXTURE_GENERATED_ID_UNAVAILABLE');
            row[fixture.generated_id] = generated;
            quality.validateValues(row, tablePolicy.constraints);
          }
          owned.push(row);
        }
        // Verify inserted values, not only the affected-row count.
        const [actual] = await connection.query(`SELECT * FROM ${quote(mapping.table)} WHERE ${quote(mapping.lease_column)} = ?`, [lease]);
        const expectedAll = plan.tables.filter((m) => m.table === mapping.table && m.lease_column === mapping.lease_column && exports[m.id]).flatMap((m) => exports[m.id].rows);
        const unmatched = [...actual];
        for (const row of expectedAll) {
          const match = unmatched.findIndex((r) => Object.entries(row).every(([k, v]) => {
            if (v === null) return r[k] === null;
            if (typeof v === 'number' || typeof v === 'boolean') return r[k] !== null && r[k] !== undefined && String(r[k]).trim() !== '' && Number(r[k]) === Number(v);
            return String(r[k]) === String(v);
          }));
          if (match < 0) throw new Error('FIXTURE_INSERT_VERIFICATION_FAILED');
          unmatched.splice(match, 1);
        }
        if (unmatched.length) throw new Error('FIXTURE_UNEXPECTED_OWNED_ROWS');
        manifest.data_snapshot[fixture.id].writer_verified = true;
        // Persist the exact generated keys before committing; lease cleanup also
        // covers a crash between commit and the next manifest update.
        save('preparing');
      }
      await connection.commit();
    } catch (error) { await connection.rollback().catch(() => {}); throw error; }
    finally { await connection.end(); }
    save('prepared');
    // Read through a fresh connection to prove committed DB visibility.
    const reader = await connect(plan.connection);
    try {
      for (const mapping of plan.tables) {
        const wanted = plan.tables.filter((m) => m.table === mapping.table && m.lease_column === mapping.lease_column).reduce((n, m) => n + exports[m.id].rows.length, 0);
        const [visible] = await reader.query(`SELECT COUNT(*) AS count FROM ${quote(mapping.table)} WHERE ${quote(mapping.lease_column)} = ?`, [lease]);
        if (Number(visible[0]?.count) !== wanted) throw new Error('FIXTURE_COMMITTED_ROWS_NOT_VISIBLE');
      }
      for (const fixture of plan.fixtures) for (const check of fixture.checks || []) {
        if (plan.readiness_mode === 'direct-database' && check.reader !== undefined) continue;
        const declaredReader = check.reader ? await connect(quality.readerConnection(plan.policy, check.reader)) : reader;
        try {
          const [rows] = await declaredReader.query(check.sql, (check.params || []).map((v) => expand(v, values)));
          if (!Array.isArray(rows) || rows.length !== check.rowCount) throw new Error('FIXTURE_READINESS_CHECK_FAILED');
          manifest.data_snapshot[fixture.id].checks.push({
            reader: check.reader || 'writer', expected_count: check.rowCount, actual_count: rows.length,
          });
        } finally { if (declaredReader !== reader) await declaredReader.end(); }
      }
    } finally { await reader.end(); }
    save('running');
    result = await execute({ fixtures: exports });
  } catch (error) { primaryError = error; }
  // Cleanup runs on insert failure, validation failure and execution failure.
  try {
    save('cleaning');
    await cleanLease(plan, lease, connect);
    manifest.cleanup = { status: 'verified', remaining_rows: 0, completed_at: new Date().toISOString() };
    save('cleaned');
  } catch (error) {
    manifest.failure_stage = 'cleanup';
    manifest.cleanup = { status: 'failed', remaining_rows: null };
    save('cleanup-failed');
    throw new Error(`FIXTURE_CLEANUP_FAILED: ${file}`, { cause: error });
  }
  if (primaryError) {
    manifest.failure_stage = 'prepare-or-execute';
    manifest.failure_code = primaryError.message;
    save('cleaned');
    throw new Error(`FIXTURE_EXECUTION_FAILED: ${file}`, { cause: primaryError });
  }
  return { result, fixture: { lease, manifest: file, status: 'cleaned' } };
}

async function withTaskFixtures(options) {
  const plan = fixturePlan(options.task, options.environment);
  if (!plan) return { result: await options.execute({}), fixture: null };
  fs.mkdirSync(options.manifestDirectory, { recursive: true });
  const lock = path.join(options.manifestDirectory, '.fixture.lock');
  let fd;
  try { fd = fs.openSync(lock, 'wx'); }
  catch { throw new Error('FIXTURE_RUN_LOCKED: recover an interrupted run before retrying'); }
  try {
    fs.writeFileSync(fd, JSON.stringify({ pid: process.pid }));
    fs.closeSync(fd); fd = undefined;
    for (const name of fs.readdirSync(options.manifestDirectory).filter((f) => f.endsWith('.json'))) {
      if (readDocument(path.join(options.manifestDirectory, name)).status !== 'cleaned') throw new Error('FIXTURE_RECOVERY_REQUIRED');
    }
    return await executeFixtureLifecycle(options);
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
    fs.unlinkSync(lock);
  }
}

async function recoverFixtures({ task, environment, manifestFile, expectedRunId, connect = mysql.createConnection }) {
  const plan = fixturePlan(task, environment), m = readDocument(manifestFile);
  if (!plan || m.schema_version !== 1 || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(m.lease || '')
    || (expectedRunId !== undefined && m.run_id !== expectedRunId)
    || m.task_id !== task.test_task_id || m.definition_hash !== plan.definition_hash || m.target_hash !== plan.target_hash
    || (m.policy_hash !== undefined && m.policy_hash !== hashDefinition(plan.policy))
    || hashDefinition(m.tables) !== hashDefinition(plan.tables)) throw new Error('FIXTURE_RECOVERY_MANIFEST_MISMATCH');
  const lock = path.join(path.dirname(manifestFile), '.fixture.lock');
  if (fs.existsSync(lock)) {
    const owner = JSON.parse(fs.readFileSync(lock, 'utf8'));
    if (!Number.isSafeInteger(owner.pid) || owner.pid <= 0) throw new Error('FIXTURE_LOCK_OWNER_INVALID');
    let alive = true;
    try { process.kill(owner.pid, 0); } catch (error) { if (error.code === 'ESRCH') alive = false; }
    if (alive) throw new Error('FIXTURE_RECOVERY_REFUSES_ACTIVE_PROCESS');
    fs.unlinkSync(lock);
  }
  const fd = fs.openSync(lock, 'wx');
  fs.writeFileSync(fd, JSON.stringify({ pid: process.pid }));
  fs.closeSync(fd);
  try {
  await cleanLease(plan, m.lease, connect);
  writeDocument(manifestFile, { ...m, status: 'cleaned', recovered_at: new Date().toISOString(),
    cleanup: { status: 'verified', remaining_rows: 0, completed_at: new Date().toISOString() } });
  return { status: 'cleaned', lease: m.lease };
  } catch (error) {
    writeDocument(manifestFile, { ...m, status: 'cleanup-failed', recovery_failed_at: new Date().toISOString(),
      cleanup: { status: 'failed', remaining_rows: null } });
    throw error;
  } finally { fs.unlinkSync(lock); }
}

module.exports = { fixtureDefinitionIssues, fixturePlan, withTaskFixtures, recoverFixtures };
