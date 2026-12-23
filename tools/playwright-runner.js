'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { withPerformance, measure } = require('./execution-performance');
const { withRunBrowser, closeContexts, navigate, readonlyPageKey } = require('./run-browser');
const XLSX = require('xlsx');
const {
  ROOT,
  RUNTIME_ROOT,
  ensureDir,
  readDocument,
  redact,
} = require('./common');
const { loadTestTask, resolveCaseSource } = require('./test-task-state');
const { fixturePlan, withTaskFixtures } = require('./data-fixtures');
const { selectCases, executableIssues } = require('./case-source');
const { verifyContext, contextBoundary, waitForPageReady } = require('./context-preflight');
const { loadEnvFile } = require('./integrations/tapd');
const { queryReadOnly, executeWrite } = require('./database');
const { BUSINESS_ACTIONS, locatorFor, performBusinessAction, snapshotAll, waitSettled } = require('./business-actions');
const { getSystemProfile, safeNavigationUrl } = require('./system-routing');
const { loadSystemCatalog, mergeEnvironmentWithCatalog } = require('./project-config');
const {
  loadRun,
  startAttempt,
  updateCheckpoint,
  finishAttempt,
  completeRun,
  recordRunFixtures,
} = require('./run-state');

const {
  DIRECT_DB_WRITE_ACTIONS,
  actionCapabilities,
  actionValidationIssues,
} = require('./action-contract');

function environmentConfig(environmentRef) {
  loadEnvFile();
  const explicit = process.env.PLAYWRIGHT_ENV_FILE;
  const isFile = /\.(json|ya?ml)$/i.test(environmentRef);
  const marketFile = path.join(ROOT, 'environments', 'market-admin-test.json');
  const market = environmentRef === 'market-admin-test' || (isFile && path.resolve(ROOT, environmentRef) === marketFile);
  if (market && explicit && path.resolve(explicit) !== marketFile) throw Error('MARKET_ENVIRONMENT_OVERRIDE_DENIED');
  if (market && !fs.existsSync(marketFile)) throw Error('ENVIRONMENT_FILE_NOT_FOUND');
  const file = explicit ? path.resolve(explicit) : isFile
    ? path.resolve(ROOT, environmentRef)
    : path.join(ROOT, 'environments', `${environmentRef}.json`);
  if ((explicit || isFile) && !fs.existsSync(file)) throw Error('ENVIRONMENT_FILE_NOT_FOUND');
  const environment = fs.existsSync(file)
    ? readDocument(file)
    : { baseURL: process.env.PLAYWRIGHT_BASE_URL || undefined };
  const workbenchFile = path.join(ROOT, 'test-workbench.yaml');
  const workbench = fs.existsSync(workbenchFile) ? readDocument(workbenchFile) : {};
  const catalog = loadSystemCatalog(process.env.HARNESS_PROJECT_CONFIG || workbench.project_config);
  const merged = {
    ...mergeEnvironmentWithCatalog(environment, catalog),
    database_mode: environment.database_mode || workbench.defaults?.database_mode || 'read-write',
  };
  if (market && environment.market_admin_from_env !== true) throw Error('MARKET_ENVIRONMENT_CONFIG_INVALID');
  return environment.market_admin_from_env
    ? require('./market-session').configureMarket(merged, require('./market-session').projectUrls().admin)
    : merged;
}
function actionActorIds(actions) {
  return [...new Set(actions.map((action) => action.actor || 'primary'))];
}

function evidencePath(runFile, testCase, number) {
  const dir = path.join(require('./output-report').attemptDir(runFile,testCase,number),'screenshots');
  ensureDir(dir);
  return path.join(dir, 'execution.png');
}

function getPath(value, dottedPath) {
  if (!dottedPath) return value;
  return dottedPath.split('.').reduce((current, key) => current?.[key], value);
}

const fixtureSnapshot = Symbol('fixtureSnapshot');
function runtimeValues(fixtureValues = {}) {
  const values = structuredClone(fixtureValues);
  values[fixtureSnapshot] = structuredClone(fixtureValues);
  return values;
}

function resolveTemplates(value, values = {}) {
  if (Array.isArray(value)) return value.map((item) => resolveTemplates(item, values));
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, resolveTemplates(item, values)]));
  }
  if (typeof value !== 'string') return value;
  const exact = value.match(/^\$\{(ENV|RESULT|FIXTURE):([^}]+)}$/);
  if (exact) {
    if (exact[1] === 'FIXTURE') {
      const result = getPath(values[fixtureSnapshot], exact[2]);
      if (result === undefined) throw new Error(`FIXTURE_VALUE_NOT_FOUND: ${exact[2]}`);
      return structuredClone(result);
    }
    if (exact[1] === 'ENV') {
      if (process.env[exact[2]] === undefined) throw new Error(`ENV_VALUE_NOT_FOUND: ${exact[2]}`);
      return process.env[exact[2]];
    }
    const [name, ...pathParts] = exact[2].split('.');
    const result = getPath(values[name], pathParts.join('.'));
    if (result === undefined) throw new Error(`RESULT_VALUE_NOT_FOUND: ${exact[2]}`);
    return result;
  }
  return value.replace(/\$\{FIXTURE:([^}]+)}/g, (_match, ref) => {
    const result = getPath(values[fixtureSnapshot], ref);
    if (result === undefined) throw new Error(`FIXTURE_VALUE_NOT_FOUND: ${ref}`);
    return String(result);
  }).replace(/\$\{ENV:([^}]+)}/g, (_match, name) => {
    if (process.env[name] === undefined) throw new Error(`ENV_VALUE_NOT_FOUND: ${name}`);
    return process.env[name];
  }).replace(/\$\{RESULT:([^}]+)}/g, (_match, ref) => {
    const [name, ...pathParts] = ref.split('.');
    const result = getPath(values[name], pathParts.join('.'));
    if (result === undefined) throw new Error(`RESULT_VALUE_NOT_FOUND: ${ref}`);
    return String(result);
  });
}

function deepContains(actual, expected) {
  if (expected === actual) return true;
  if (Array.isArray(expected)) {
    return Array.isArray(actual)
      && expected.length === actual.length
      && expected.every((item, index) => deepContains(actual[index], item));
  }
  if (expected && typeof expected === 'object') {
    return actual && typeof actual === 'object'
      && Object.entries(expected).every(([key, value]) => deepContains(actual[key], value));
  }
  return false;
}

function assertApiResponse(result, action) {
  const expected = action.expect || {};
  const statusExpectation = expected.status ?? action.expectStatus;
  if (statusExpectation !== undefined) {
    const statuses = Array.isArray(statusExpectation) ? statusExpectation : [statusExpectation];
    if (!statuses.map(Number).includes(result.status)) {
      throw new Error(`ASSERTION_FAILED: API status ${result.status} is not one of ${statuses.join(', ')}`);
    }
  } else if (!action.allowFailureStatus && (result.status < 200 || result.status >= 300)) {
    throw new Error(`ASSERTION_FAILED: API status ${result.status} is not successful`);
  }
  const bodyIncludes = expected.bodyIncludes ?? action.expectBodyIncludes;
  if (bodyIncludes !== undefined && !result.body.includes(String(bodyIncludes))) {
    throw new Error('ASSERTION_FAILED: API response body does not contain expected text');
  }
  const expectedJson = expected.json ?? action.expectJson;
  if (expectedJson !== undefined && !deepContains(result.json, expectedJson)) {
    throw new Error('ASSERTION_FAILED: API JSON response does not contain expected values');
  }
  const expectedHeaders = expected.headers || action.expectHeaders;
  if (expectedHeaders) {
    for (const [name, value] of Object.entries(expectedHeaders)) {
      const actual = result.headers[String(name).toLowerCase()];
      if (actual === undefined || !String(actual).includes(String(value))) {
        throw new Error(`ASSERTION_FAILED: API header ${name} does not match`);
      }
    }
  }
  if (expected.records !== undefined) return require('./record-oracle').assertObjectRecords(getPath(result.json, expected.records.path), expected.records);
}

function assertDatabaseResult(result, action) {
  const expected = action.expect || {};
  if (expected.rowCount !== undefined && result.rowCount !== Number(expected.rowCount)) {
    throw new Error(`ASSERTION_FAILED: DB row count ${result.rowCount} does not equal ${expected.rowCount}`);
  }
  if (expected.minRows !== undefined && result.rowCount < Number(expected.minRows)) {
    throw new Error(`ASSERTION_FAILED: DB row count ${result.rowCount} is below ${expected.minRows}`);
  }
  if (expected.maxRows !== undefined && result.rowCount > Number(expected.maxRows)) {
    throw new Error(`ASSERTION_FAILED: DB row count ${result.rowCount} exceeds ${expected.maxRows}`);
  }
  if (expected.firstRow !== undefined && !deepContains(result.rows[0], expected.firstRow)) {
    throw new Error('ASSERTION_FAILED: DB first row does not contain expected values');
  }
  if (expected.containsRow !== undefined && !result.rows.some((row) => deepContains(row, expected.containsRow))) {
    throw new Error('ASSERTION_FAILED: DB result does not contain expected row');
  }
  if (Object.prototype.hasOwnProperty.call(expected, 'scalar')) {
    const firstRow = result.rows[0];
    const scalar = firstRow && typeof firstRow === 'object' ? firstRow[Object.keys(firstRow)[0]] : undefined;
    if (!deepContains(scalar, expected.scalar)) {
      throw new Error(`ASSERTION_FAILED: DB scalar result ${scalar} does not equal expected value`);
    }
  }
  if (expected.records !== undefined) return require('./record-oracle').assertObjectRecords(result.rows, expected.records);
}

async function performApiRequest(action, context) {
  const method = String(action.method || 'GET').toUpperCase();
  const options = {
    method,
    headers: resolveTemplates(action.headers || {}, context.values),
    params: resolveTemplates(action.params, context.values),
    timeout: Number(action.timeout || 30000),
    failOnStatusCode: false,
  };
  if (action.json !== undefined) {
    options.data = resolveTemplates(action.json, context.values);
    if (!Object.keys(options.headers).some((name) => name.toLowerCase() === 'content-type')) {
      options.headers['content-type'] = 'application/json';
    }
  } else if (action.data !== undefined || action.body !== undefined) {
    options.data = resolveTemplates(action.data ?? action.body, context.values);
  }
  if (action.form !== undefined) options.form = resolveTemplates(action.form, context.values);
  if (action.multipart !== undefined) options.multipart = resolveTemplates(action.multipart, context.values);
  if (action.created_resource && !context.resources) throw new Error('RESOURCE_SESSION_REQUIRED');
  const intent = action.created_resource ? context.resources.intent(action.created_resource.kind, context.stepIndex) : null;
  const response = await context.browserContext.request.fetch(
    resolveTemplates(action.url, context.values),
    options,
  );
  const body = await response.text();
  let json;
  try { json = JSON.parse(body); } catch { json = undefined; }
  const result = {
    status: response.status(),
    ok: response.ok(),
    headers: Object.fromEntries(Object.entries(response.headers()).map(([key, value]) => [key.toLowerCase(), value])),
    body,
    json,
  };
  if (intent && result.ok) context.resources.created(intent, getPath(json, action.created_resource.id_path));
  const checks = assertApiResponse(result, resolveTemplates(action, context.values));
  if (action.saveAs) context.values[action.saveAs] = result;
  return { ...checks, type: 'api-request', method, status: result.status, saved_as: action.saveAs || null };
}

async function installMockResponse(page, action, context) {
  const pattern = resolveTemplates(action.url || action.pattern, context.values);
  const status = Number(action.status || 200);
  const method = action.method ? String(action.method).toUpperCase() : null;
  const headers = resolveTemplates(action.headers || {}, context.values);
  let body;
  if (action.json !== undefined) {
    body = JSON.stringify(resolveTemplates(action.json, context.values));
    if (!Object.keys(headers).some((name) => name.toLowerCase() === 'content-type')) {
      headers['content-type'] = 'application/json; charset=utf-8';
    }
  } else {
    body = String(resolveTemplates(action.body ?? '', context.values));
  }
  await page.route(pattern, async (route) => {
    if (method && route.request().method().toUpperCase() !== method) {
      await route.continue();
      return;
    }
    if (action.delayMs) await new Promise((resolve) => setTimeout(resolve, Number(action.delayMs)));
    await route.fulfill({ status, headers, body });
  }, action.times ? { times: Number(action.times) } : undefined);
  return { type: 'mock-response', status, pattern: String(pattern) };
}

async function performDatabaseQuery(action, context) {
  const mode = context.environment?.database_mode || 'read-write';
  if (mode === 'disabled') throw new Error('DATABASE_QUERY_DISABLED');
  if (!['read-only', 'read-write'].includes(mode)) throw new Error(`UNSUPPORTED_DATABASE_MODE: ${mode}`);
  const query = context.databaseQuery || queryReadOnly;
  const result = await query({
    environment: context.environment,
    sql: resolveTemplates(action.sql, context.values),
    params: resolveTemplates(action.params || [], context.values),
    timeout: action.timeout || context.environment?.database?.queryTimeout || 30000,
  });
  let checks;
  try { checks = assertDatabaseResult(result, resolveTemplates(action, context.values)); }
  catch (error) {
    if (context.databaseQuery) throw error;
    throw Error('ASSERTION_FAILED: DB result mismatch');
  }
  if (action.saveAs) context.values[action.saveAs] = result;
  return { ...checks, type: 'db-query', row_count: result.rowCount, saved_as: action.saveAs || null };
}

function assertDatabaseWriteResult(result, action) {
  const expected = action.expect || {};
  if (expected.affectedRows !== undefined && result.affectedRows !== expected.affectedRows) {
    throw new Error(`ASSERTION_FAILED: database affectedRows ${result.affectedRows} !== ${expected.affectedRows}`);
  }
  if (expected.minAffectedRows !== undefined && result.affectedRows < expected.minAffectedRows) {
    throw new Error(`ASSERTION_FAILED: database affectedRows ${result.affectedRows} < ${expected.minAffectedRows}`);
  }
  if (expected.maxAffectedRows !== undefined && result.affectedRows > expected.maxAffectedRows) {
    throw new Error(`ASSERTION_FAILED: database affectedRows ${result.affectedRows} > ${expected.maxAffectedRows}`);
  }
  if (expected.insertId !== undefined && result.insertId !== expected.insertId) {
    throw new Error(`ASSERTION_FAILED: database insertId ${result.insertId} !== ${expected.insertId}`);
  }
}

async function performDatabaseWrite(action, context) {
  const mode = context.environment?.database_mode || 'read-write';
  if (mode === 'disabled') throw new Error('DATABASE_WRITE_DISABLED');
  if (mode !== 'read-write') throw new Error(`DATABASE_WRITE_REQUIRES_READ_WRITE_MODE: ${mode}`);
  if (!context.databaseWrite) {
    const {task,run} = context;
    if (!task?.environment_ref || task.environment_ref !== run?.environment_ref ||
      ![task,run].every(x=>Array.isArray(x.execution_policy?.allowed) && x.execution_policy.allowed.includes('direct-db-write') &&
        !x.execution_policy.forbidden?.includes('direct-db-write'))) throw Error('DATABASE_WRITE_NOT_AUTHORIZED');
    if (task.environment_ref !== 'market-admin-test') {
      if (!/^[a-z0-9_-]+-test$/.test(task.environment_ref)) throw Error('DATABASE_WRITE_ENVIRONMENT_MISMATCH');
      const envFile = path.join(ROOT,'environments',task.environment_ref+'.json');
      const original = readDocument(envFile);
      if (!original.database || original.database_mode!=='read-write' ||
        require('./common').hashDefinition(original.database)!==require('./common').hashDefinition(context.environment.database)) {
        throw Error('DATABASE_WRITE_ENVIRONMENT_MISMATCH');
      }
    }
  }
  const write = context.databaseWrite || executeWrite;
  const result = await write({
    environment: context.environment,
    sql: resolveTemplates(action.sql, context.values),
    params: resolveTemplates(action.params || [], context.values),
    timeout: action.timeout || context.environment?.database?.queryTimeout || 30000,
    allowFullTable: action.allowFullTable === true,
    expected: action.expect?.affectedRows,
  });
  assertDatabaseWriteResult(result, action);
  if (action.saveAs) context.values[action.saveAs] = result;
  return {
    type: 'db-write',
    affected_rows: result.affectedRows,
    insert_id: result.insertId ?? null,
    saved_as: action.saveAs || null,
  };
}


function normalizeText(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim();
}

async function tableHeaders(table) {
  let cells = table.locator('thead th');
  let count = await cells.count();
  if (count === 0) {
    cells = table.locator('tr').first().locator('th,td');
    count = await cells.count();
  }
  return Promise.all(Array.from({ length: count }, (_, index) => cells.nth(index).innerText().then(normalizeText)));
}

async function tableRows(table) {
  let rows = table.locator('tbody tr');
  let count = await rows.count();
  if (count === 0) {
    const all = table.locator('tr');
    const allCount = await all.count();
    count = Math.max(0, allCount - 1);
    rows = all;
  }
  return { rows, count };
}

function assertExpectedColumns(actual, expected, ordered = true) {
  const wanted = expected.map(normalizeText);
  if (ordered && (actual.length !== wanted.length || actual.some((value, index) => value !== wanted[index]))) {
    throw new Error(`ASSERTION_FAILED: table columns [${actual.join(', ')}] do not equal [${wanted.join(', ')}]`);
  }
  if (!ordered && wanted.some((value) => !actual.includes(value))) {
    throw new Error('ASSERTION_FAILED: table columns do not contain all expected columns');
  }
}

function downloadPath(context, value) {
  const raw = resolveTemplates(value, context.values);
  if (!raw) return null;
  const root = path.resolve(context.downloadsDir || path.dirname(context.evidenceFile));
  const candidate = path.isAbsolute(String(raw)) ? String(raw) : path.resolve(root, String(raw));
  const relative = path.relative(root, candidate);
  if (relative.startsWith('..') || path.isAbsolute(relative)) throw new Error('DOWNLOAD_PATH_OUTSIDE_EVIDENCE');
  ensureDir(path.dirname(candidate));
  return candidate;
}

function getSavedFile(context, action) {
  const value = context.values[action.fileFrom || action.saveAs];
  const file = typeof value === 'string' ? value : value?.path;
  if (!file) throw new Error(`DOWNLOAD_RESULT_NOT_FOUND: ${action.fileFrom || action.saveAs}`);
  if (!fs.existsSync(file)) throw new Error(`DOWNLOADED_FILE_NOT_FOUND: ${file}`);
  return file;
}

function workbookRows(file, action) {
  const workbook = XLSX.readFile(file, { cellDates: true, raw: true });
  const sheetName = action.sheet || workbook.SheetNames[0];
  if (!sheetName || !workbook.Sheets[sheetName]) throw new Error(`WORKSHEET_NOT_FOUND: ${sheetName || '(first)'}`);
  return XLSX.utils.sheet_to_json(workbook.Sheets[sheetName], { header: 1, defval: null, raw: true });
}

async function performDownload(page, action, context) {
  const [download] = await Promise.all([
    page.waitForEvent('download', { timeout: action.timeout || 30000 }),
    locatorFor(page, action.selector, action).click({ timeout: action.timeout || 30000 }),
  ]);
  const suggested = download.suggestedFilename();
  const finalPath = downloadPath(context, action.path || action.fileName || suggested);
  await download.saveAs(finalPath);
  const result = { type: 'download', path: finalPath, file_name: suggested, save_as: action.saveAs || null };
  if (action.saveAs) context.values[action.saveAs] = result;
  return result;
}

async function performTableAction(page, action, context) {
  const table = locatorFor(page, action.selector || 'table', action).first();
  if (action.action === 'expect-table-columns') {
    const actual = await tableHeaders(table);
    assertExpectedColumns(actual, action.columns, action.ordered !== false);
    return { type: action.action, columns: actual };
  }
  if (action.action === 'expect-table-row-count') {
    const { rows: allRows, count } = await tableRows(table);
    const rowCount = await allRows.count();
    const effective = allRows.locator('tbody tr').count ? count : Math.max(0, rowCount - 1);
    const actual = count || effective;
    if (action.rowCount !== undefined && actual !== Number(action.rowCount)) throw new Error(`ASSERTION_FAILED: table row count ${actual} does not equal ${action.rowCount}`);
    if (action.minRows !== undefined && actual < Number(action.minRows)) throw new Error(`ASSERTION_FAILED: table row count ${actual} is below ${action.minRows}`);
    if (action.maxRows !== undefined && actual > Number(action.maxRows)) throw new Error(`ASSERTION_FAILED: table row count ${actual} exceeds ${action.maxRows}`);
    if (action.saveAs) context.values[action.saveAs] = { count: actual };
    return { type: action.action, row_count: actual, saved_as: action.saveAs || null };
  }
  if (action.action === 'expect-cell-value') {
    const headers = await tableHeaders(table);
    const bodyRows = table.locator('tbody tr');
    const count = await bodyRows.count();
    const rowIndex = Number(action.row ?? action.rowIndex ?? 0);
    if (rowIndex >= count) throw new Error(`ASSERTION_FAILED: table row ${rowIndex} not found`);
    let columnIndex = action.columnIndex;
    if (columnIndex === undefined && action.column !== undefined) columnIndex = typeof action.column === 'number' ? action.column : headers.indexOf(normalizeText(action.column));
    if (columnIndex === undefined || Number(columnIndex) < 0) throw new Error('ASSERTION_FAILED: table column not found');
    const actual = normalizeText(await bodyRows.nth(rowIndex).locator('td,th').nth(Number(columnIndex)).innerText());
    const expected = normalizeText(resolveTemplates(action.value ?? action.includes, context.values));
    if (action.includes !== undefined ? !actual.includes(expected) : actual !== expected) throw new Error(`ASSERTION_FAILED: table cell ${actual} does not match ${expected}`);
    return { type: action.action, row: rowIndex, column: Number(columnIndex), value: actual };
  }
}

function assertDownloadedFile(action, context) {
  const file = getSavedFile(context, action);
  if (action.extension && path.extname(file).toLowerCase() !== String(action.extension).toLowerCase()) throw new Error(`ASSERTION_FAILED: downloaded extension ${path.extname(file)} does not equal ${action.extension}`);
  if (action.minBytes !== undefined && fs.statSync(file).size < Number(action.minBytes)) throw new Error(`ASSERTION_FAILED: downloaded file is smaller than ${action.minBytes} bytes`);
  return { type: 'assert-download', file, bytes: fs.statSync(file).size };
}

async function performFileAction(action, context) {
  const file = getSavedFile(context, action);
  const rows = workbookRows(file, action);
  if (action.action === 'expect-file-records') {
    const result = require('./table-records').assertTableRecords((rows[0] || []).map(normalizeText), rows.slice(1),
      {...resolveTemplates(action,context.values),selector:file});
    return {type:action.action,file,...result};
  }
  if (action.action === 'expect-file-columns') {
    const actual = (rows[0] || []).map(normalizeText);
    assertExpectedColumns(actual, action.columns, action.ordered !== false);
    return { type: action.action, file, columns: actual };
  }
  if (action.action === 'expect-file-row-count') {
    const actual = Math.max(0, rows.length - (action.header === false ? 0 : 1));
    if (action.rowCount !== undefined && actual !== Number(action.rowCount)) throw new Error(`ASSERTION_FAILED: file row count ${actual} does not equal ${action.rowCount}`);
    if (action.minRows !== undefined && actual < Number(action.minRows)) throw new Error(`ASSERTION_FAILED: file row count ${actual} is below ${action.minRows}`);
    if (action.maxRows !== undefined && actual > Number(action.maxRows)) throw new Error(`ASSERTION_FAILED: file row count ${actual} exceeds ${action.maxRows}`);
    return { type: action.action, file, row_count: actual };
  }
  if (action.action === 'expect-file-cell-type') {
    const row = Number(action.row ?? 1);
    const headers = (rows[0] || []).map(normalizeText);
    const column = action.columnIndex ?? (typeof action.column === 'number' ? action.column : headers.indexOf(normalizeText(action.column)));
    if (column === undefined || Number(column) < 0) throw new Error('ASSERTION_FAILED: file column not found');
    const value = rows[row]?.[Number(column)];
    const type = value === null || value === undefined || value === '' ? 'blank' : (typeof value === 'number' ? 'number' : typeof value === 'boolean' ? 'boolean' : value instanceof Date ? 'date' : 'string');
    if (type !== String(action.type).toLowerCase()) throw new Error(`ASSERTION_FAILED: file cell type ${type} does not equal ${action.type}`);
    return { type: action.action, file, row, column: Number(column), cell_type: type };
  }
}

function systemTargetUrl(baseURL, targetPath) {
  if (!targetPath) return baseURL;
  if (String(targetPath).startsWith('#')) return `${String(baseURL).split('#')[0]}${targetPath}`;
  return new URL(targetPath, String(baseURL).endsWith('/') ? baseURL : `${baseURL}/`).href;
}

async function performGotoSystem(page, action, context) {
  const profile = getSystemProfile(context.environment, action.system);
  const timeout = action.timeout || 30000;

  if (profile.entrySelector) {
    const entry = page.locator(profile.entrySelector).first();
    const attribute = profile.entryAttribute || 'href';
    const rawEntry = await entry.getAttribute(attribute, { timeout });
    if (!rawEntry) throw new Error(`SYSTEM_ENTRY_NOT_FOUND: ${action.system}`);
    const entryUrl = new URL(rawEntry.trim(), page.url()).href;
    checkMarketTarget(context.environment, entryUrl);
    await navigate(page, entryUrl, action);
  } else if (!profile.baseURL) {
    throw new Error(`SYSTEM_BASE_URL_NOT_FOUND: ${action.system}`);
  }

  if (action.path || (!profile.entrySelector && profile.baseURL)) {
    if (!profile.baseURL) throw new Error(`SYSTEM_BASE_URL_NOT_FOUND: ${action.system}`);
    const target = systemTargetUrl(profile.baseURL, resolveTemplates(action.path || '', context.values));
    checkMarketTarget(context.environment, target);
    await navigate(page, target, action);
  }

  if (action.waitMs) await page.waitForTimeout(Number(action.waitMs));
  if (action.verify !== false) {
    if (profile.urlIncludes && !page.url().includes(profile.urlIncludes)) {
      throw new Error(`ASSERTION_FAILED: system ${action.system} URL does not include ${profile.urlIncludes}`);
    }
    if (profile.titleIncludes) {
      const title = await page.title();
      if (!title.includes(profile.titleIncludes)) {
        throw new Error(`ASSERTION_FAILED: system ${action.system} title does not include ${profile.titleIncludes}`);
      }
    }
  }
  return { type: 'goto-system', system: action.system, url: safeNavigationUrl(page.url()) };
}

async function performAction(page, action, context) {
  if (action.action === 'assert-data') return require('./data-assertion').perform(action, context, resolveTemplates);
  const resolved = await require('./page-controls').resolveControl(page, action, locatorFor);
  if (resolved.binding) {
    const result = await performAction(page, resolved.action, context);
    return { ...(result || {}), control_binding: resolved.binding };
  }
  const name = action.action;
  const selector = action.selector;
  if (BUSINESS_ACTIONS.has(name)) return performBusinessAction(page, resolveTemplates(action, context.values), context);
  switch (name) {
    case 'upload': {
      const files = action.files.map(file => require('./common').resolveProjectPath(fs.realpathSync(require('./common').resolveProjectPath(file))));
      await locatorFor(page, action.selector, action).setInputFiles(files, { timeout: action.timeout || 30000 });
      return { type: 'upload', file_count: files.length };
    }
    case 'wait-for-state': {
      const definition = resolveTemplates(action, context.values);
      const loc = locatorFor(page, definition.selector, definition);
      return require('./state-wait').waitForState(async remaining => {
        if (await loc.count() !== 1) throw new Error('STATE_CONTROL_NOT_UNIQUE');
        const timeout = Math.max(1, Math.min(remaining, 10000));
        return definition.attribute ? loc.getAttribute(definition.attribute, { timeout }) : loc.innerText({ timeout });
      }, definition);
    }
    case 'goto': {
      const target = resolveTemplates(action.url, context.values);
      checkMarketTarget(context.environment, target);
      await navigate(page, target, action, context.baseURL);
      break;
    }
    case 'goto-system':
      return performGotoSystem(page, action, context);
    case 'click': {
      const home = context.environment?.market_admin_from_env && context.environment.systems?.dasheng?.baseURL;
      if (home && action.phase === 'navigation' && page.url().split(/[?#]/)[0] === home) {
        const timeout = action.timeout || 30000;
        const start = performance.now();
        await require('./market-session').waitForMarketMenu(page, locatorFor(page, selector, action), home, timeout);
        action = { ...action, timeout: Math.max(1, Math.ceil(timeout - (performance.now() - start))) };
      }
      if (action.selector?.role === 'button' && action.selector?.name === '\u67e5\u8be2') context.values.__beforeQuery = await snapshotAll(page);
      if (action.response_path_suffix) {
        const [response] = await Promise.all([
          page.waitForResponse(r => new URL(r.url()).pathname.endsWith(action.response_path_suffix), {timeout:action.timeout || 30000}),
          locatorFor(page, selector, action).click({timeout:action.timeout || 30000}),
        ]);
        await response.finished();
        const body = response.request().postDataJSON() || {};
        return {type:'click',response_path:new URL(response.url()).pathname,status:response.status(),
          request_fields:Object.fromEntries((action.request_fields || []).map(key=>[key,body[key]]))};
      }
      for (let i = 0; i < Number(action.repeat || 1); i += 1) {
        await locatorFor(page, selector, action).click({ timeout: action.timeout || 30000 });
        if (action.interval_ms) await page.waitForTimeout(Number(action.interval_ms));
      }
      if (action.selector?.role === 'button' && action.selector?.name === '\u67e5\u8be2') await waitSettled(page, action.timeout || 15000);
      break;
    }
    case 'fill': {
      const value = action.valueFromEnv ? resolveTemplates(`\${ENV:${action.valueFromEnv}}`, context.values) : resolveTemplates(action.value, context.values);
      await locatorFor(page, selector, action).fill(String(value ?? ''), { timeout: action.timeout || 30000 });
      break;
    }
    case 'press':
      await locatorFor(page, selector, action).press(action.key, { timeout: action.timeout || 30000 });
      break;
    case 'select-option':
      if (action.option) {
        const input = locatorFor(page, selector, action);
        await input.click();
        const option = page.locator('.el-select-dropdown:not([style*="display: none"]) .el-select-dropdown__item').filter({ hasText: action.option }).last();
        await option.waitFor({state:'visible',timeout:action.timeout || 15000}).catch(() => {
          throw new Error(`ASSERTION_FAILED: option ${action.option} is not visible`);
        });
        await option.click();
      } else await locatorFor(page, selector, action).selectOption(resolveTemplates(action.value, context.values), { timeout: action.timeout || 30000 });
      break;
    case 'check':
      await locatorFor(page, selector, action).check({ timeout: action.timeout || 30000 });
      break;
    case 'uncheck':
      await locatorFor(page, selector, action).uncheck({ timeout: action.timeout || 30000 });
      break;
    case 'wait':
      await page.waitForTimeout(Number(action.ms || 500));
      break;
    case 'expect-visible':
      await locatorFor(page, selector, action).waitFor({ state: 'visible', timeout: action.timeout || 30000 }).catch(() => {
        throw new Error(`ASSERTION_FAILED: ${JSON.stringify(selector)} is not visible`);
      });
      break;
    case 'expect-text': {
      const actual = await locatorFor(page, selector, action).innerText({ timeout: action.timeout || 30000 });
      const expected = resolveTemplates(action.text, context.values);
      if (!actual.includes(String(expected))) throw new Error(`ASSERTION_FAILED: ${selector} text does not include expected text`);
      break;
    }
    case 'expect-value': {
      const actual = await locatorFor(page, selector, action).inputValue({ timeout: action.timeout || 30000 });
      const expected = resolveTemplates(action.value ?? '', context.values);
      if (actual !== String(expected)) throw new Error(`ASSERTION_FAILED: ${selector} value does not equal expected value`);
      break;
    }
    case 'expect-url': {
      const expected = resolveTemplates(action.includes || action.url || action.value, context.values);
      await page.waitForURL(url => url.href.includes(String(expected)), { timeout: action.timeout || 30000 }).catch(() => {
        throw new Error(`ASSERTION_FAILED: URL ${page.url()} does not match`);
      });
      break;
    }
    case 'expect-table-records':
      return require('./table-records').performTableRecords(page, resolveTemplates(action, context.values));
    case 'expect-table-columns':
    case 'expect-table-row-count':
    case 'expect-cell-value':
      return performTableAction(page, action, context);
    case 'expect-empty-state': {
      if (action.tables) {
        await waitSettled(page);
        for (const title of action.tables) {
          const section = page.locator('.process-section').filter({ hasText: title }).first();
          if (await section.locator('tbody tr').count()) throw new Error(`ASSERTION_FAILED: ${title} is not empty`);
          if (!(await section.locator('.el-table__empty-text').isVisible().catch(() => false))) throw new Error(`ASSERTION_FAILED: ${title} empty state is not visible`);
        }
        break;
      }
      const visible = action.selector ? await locatorFor(page, action.selector, action).isVisible().catch(() => false) : false;
      const text = action.text ? await page.locator('body').innerText() : '';
      if (!visible && (!action.text || !text.includes(String(resolveTemplates(action.text, context.values))))) throw new Error('ASSERTION_FAILED: empty state was not found');
      break;
    }
    case 'expect-error-message': {
      const visible = action.selector ? await locatorFor(page, action.selector, action).isVisible().catch(() => false) : false;
      const text = action.text ? await page.locator('body').innerText() : '';
      if (!visible && (!action.text || !text.includes(String(resolveTemplates(action.text, context.values))))) throw new Error('ASSERTION_FAILED: error message was not found');
      break;
    }
    case 'expect-permission-denied': {
      const visible = action.selector ? await locatorFor(page, action.selector, action).isVisible().catch(() => false) : false;
      const text = action.text ? await page.locator('body').innerText() : '';
      const urlMatch = action.urlIncludes ? page.url().includes(String(resolveTemplates(action.urlIncludes, context.values))) : false;
      if (!visible && !urlMatch && (!action.text || !text.includes(String(resolveTemplates(action.text, context.values))))) throw new Error('ASSERTION_FAILED: permission denied evidence was not found');
      break;
    }
    case 'download':
      return performDownload(page, action, context);
    case 'assert-download':
      return assertDownloadedFile(action, context);
    case 'expect-file-columns':
    case 'expect-file-records':
    case 'expect-file-row-count':
    case 'expect-file-cell-type':
      return performFileAction(action, context);
    case 'screenshot':
      await page.screenshot({ path: context.evidenceFile, fullPage: action.fullPage !== false });
      break;
    case 'api-request':
      return performApiRequest(action, context);
    case 'mock-response':
      return installMockResponse(page, action, context);
    case 'db-query':
      return performDatabaseQuery(action, context);
    default:
      if (DIRECT_DB_WRITE_ACTIONS.has(name)) return performDatabaseWrite(action, context);
      throw new Error(`UNSUPPORTED_PLAYWRIGHT_ACTION: ${name}`);
  }
  return null;
}

function checkMarketTarget(environment, target) {
  if (!environment?.market_admin_from_env) return;
  const url = new URL(target, environment.baseURL);
  if (/^\/(market-admin|newdz)(\/|$)/.test(url.pathname) && url.origin !== new URL(environment.baseURL).origin) {
    throw Error('MARKET_ORIGIN_MISMATCH');
  }
}

function storageStateFor(task, actorId) {
  const suffix = actorId.toUpperCase().replace(/[^A-Z0-9]/g, '_');
  const candidate = process.env[`PLAYWRIGHT_STORAGE_STATE_${suffix}`] || process.env.PLAYWRIGHT_STORAGE_STATE;
  if (candidate && fs.existsSync(candidate)) return candidate;
  const profile = task.actors?.[actorId]?.account_profile;
  if (profile && /^[A-Za-z0-9_-]+$/.test(profile)) {
    const profileState = path.join(ROOT, '.test-workbench', 'auth', `${profile}.json`);
    if (fs.existsSync(profileState)) return profileState;
  }
  return undefined;
}

async function verifyConfiguredSessions(task, environment, runBrowser) {
  const sessions = new Map();
  const useMarketLogin = actorId => environment.market_admin_from_env &&
    actorId === 'primary' && task.actors[actorId].account_profile === 'market-admin-env';
  const actors = Object.keys(task.actors || {}).filter(actorId => useMarketLogin(actorId) || storageStateFor(task, actorId));
  if (!actors.length) return sessions;
  const browser = await runBrowser();
  await measure('browser.login', async () => {
    for (const actorId of actors) {
      const context = await browser.newContext({ storageState: useMarketLogin(actorId) ? undefined : storageStateFor(task, actorId) });
      try {
        const page = await context.newPage();
        if (useMarketLogin(actorId)) {
          await require('./market-session').authenticate(page, environment.baseURL);
          sessions.set(actorId, await context.storageState());
          continue;
        }
        await navigate(page, environment.baseURL, {});
        if (/\/login(?:[/?#]|$)/i.test(page.url()) || await page.locator('#username, input[type="password"]').count()) {
          throw new Error(`AUTH_SESSION_REQUIRED:${actorId}`);
        }
        sessions.set(actorId, await context.storageState({ indexedDB: true }));
      } finally { await context.close(); }
    }
  });
  return sessions;
}

async function executeCase(options) {
  return withPerformance(path.dirname(options.runFile), options.testCase.case_id,
    () => measure('case.total', () => runCase(options)));
}

async function runCase(options) {
  if (!options.runBrowser) return withRunBrowser(runBrowser => runCase({ ...options, runBrowser }));
  const { task, runFile, run, testCase, baseURL, environment = {}, fixtureValues = {}, sessions = new Map(), runBrowser } = options;
  const issues = [...executableIssues(testCase), ...actionValidationIssues(testCase.actions || [])];
  if (issues.length) throw new Error(`CASE_NOT_EXECUTABLE: ${testCase.case_id}: ${issues.join(', ')}`);
  const actions = testCase.actions;
  if (actions.some(a => a.action === 'assert-data')) {
    const issue = require('./data-assertion').accessIssue(task,run,environment);
    if (issue) throw Error(issue);
  }
  const capabilities = actionCapabilities(actions);
  const actorIds = actionActorIds(actions);
  const started = startAttempt(runFile, {
    caseId: testCase.case_id,
    capabilities,
    actorIds,
    evidenceMode: 'live',
  });
  const attemptId = started.attempt.attempt_id;
  const runId = started.run.run_id;
  const evidenceFile = evidencePath(runFile, testCase, started.run.results[testCase.case_id].attempts.length);
  const logStep = (index, event) => measure('evidence.persist', () => require('./output-report').step(
    runFile, testCase, attemptId, index, event, started.run.results[testCase.case_id].attempts.length));
  const contexts = new Map();
  const pages = new Map();
  const values = runtimeValues(fixtureValues);
  const resourceOwner = { run_id: runId, case_id: testCase.case_id, attempt_id: attemptId };
  values.__resource_owner = resourceOwner;
  let resources;
  let resourceResult;
  let resourceFinishStarted = false;
  const actionResults = [];
  const stepEvidence = [];
  const evidence = [];
  const screenshotFile = suffix => evidenceFile.replace(/\.png$/, `.${suffix}.png`);
  function rememberScreenshot(file, index, kind) {
    const ref = path.relative(ROOT,file).replaceAll(path.sep,'/');
    if (!evidence.includes(ref)) evidence.push(ref);
    stepEvidence.push({index,action:actions[index]?.action,kind,file:ref});
    return ref;
  }
  let activePage;
  let failedStep;
  const designResults = (failurePhase) => require('./test-design').stepResults(testCase,{actual:{
    case_revision:require('./business-verification').caseRevision(testCase),action_results:actionResults,step_evidence:stepEvidence,
    ...(failurePhase ? {failure_phase:failurePhase,failed_step:failedStep} : {})}});
  let executionPhase = 'navigation';
  let designResourceCheck;
  const boundary = contextBoundary(testCase);
  const routes = [];
  const detach = [];
  const reuseKey = readonlyPageKey(testCase, baseURL);
  let passed = false;
  function watchPage(page, actor) {
    function watch(event, listener) {
      page.on(event, listener);
      detach.push(() => page.off(event, listener));
    }
    const log=message=>fs.appendFileSync(path.join(path.dirname(path.dirname(evidenceFile)),'console.log'),require('./output-report').clean(message)+'\n');
    watch('console', message=>log({at:new Date().toISOString(),actor,type:message.type(),text:message.text()}));
    watch('pageerror', error=>log({at:new Date().toISOString(),actor,type:'pageerror',text:error.message}));
    watch('framenavigated', frame => {
      if (frame !== page.mainFrame()) return;
      routes.push({ at: new Date().toISOString(), actor, url: require('./failure-evidence').safeUrl(frame.url()) });
      if (routes.length > 100) routes.shift();
    });
  }
  async function finishResources() {
    if (!resources || resourceFinishStarted) return;
    resourceFinishStarted = true;
    const ref = path.relative(ROOT, resources.file).replaceAll(path.sep, '/');
    evidence.push(ref);
    resourceResult = await measure('data.cleanup', () => resources.finish());
  }
  const preflightPage = () => pages.get(testCase.metadata?.context_actor
    || actions[Math.max(0, (boundary || 0) - 1)]?.actor || 'primary');

  try {
    executionPhase = 'resources';
    designResourceCheck = require('./design-resources').verifyResources(testCase,{environmentRef:task.environment_ref});
    executionPhase = 'navigation';
    if (actions.some(a => a.created_resource)) resources = require('./business-resources').openResources({
      file: evidenceFile.replace(/\.png$/, '.resources.json'), owner: resourceOwner, environment,
    });
    const browser = await runBrowser();
    const reused = await runBrowser.take(reuseKey);
    for (const actorId of actorIds) {
      if (!task.actors[actorId]) throw new Error(`ACTOR_NOT_DEFINED: ${actorId}`);
      const browserContext = reused?.context || await browser.newContext({
        baseURL,
        storageState: sessions.get(actorId) || storageStateFor(task, actorId),
      });
      contexts.set(actorId, browserContext);
      pages.set(actorId, reused?.page || await browserContext.newPage());
      watchPage(pages.get(actorId), actorId);
    }

    for (let index = 0; index < actions.length; index += 1) {
      failedStep = index;
      if (boundary !== null && index === boundary) {
        executionPhase = 'page-ready';
        activePage = preflightPage();
        await measure('result.wait', () => waitForPageReady(activePage, testCase.metadata.page_ready || { checks: testCase.metadata.context_requirements }, values));
      }
      executionPhase = boundary === null ? 'action' : index < boundary ? 'navigation' : 'business';
      if (testCase.metadata?.page_ready && index > boundary) {
        executionPhase = 'page-ready';
        const failures = await verifyContext(preflightPage(), testCase.metadata.page_ready.checks, values);
        if (failures.length) throw new Error(`CONTEXT_PRECONDITION_FAILED: ${failures.join('; ')}`);
        executionPhase = 'business';
      }
      const action = actions[index];
      const actorId = action.actor || 'primary';
      let page = pages.get(actorId);
      if (!page) throw new Error(`ACTOR_PAGE_NOT_READY: ${actorId}`);
      if (action.action === 'goto' && action.new_page === true) {
        page = await contexts.get(actorId).newPage();
        pages.set(actorId, page);
        watchPage(page, actorId);
      }
      activePage = page;
      updateCheckpoint(runFile, { caseId: testCase.case_id, attemptId, checkpoint: 'before_action', stepIndex: index });
      const stepFile = screenshotFile(`step-${String(index + 1).padStart(4,'0')}`);
      logStep(index,{phase:'started',action:action.action,input:redact(action)});
      const result = await measure(actionStage(action), () => performAction(page, action, {
        evidenceFile:stepFile,
        ...(action.action === 'assert-data' || DIRECT_DB_WRITE_ACTIONS.has(action.action) ? { task, run: started.run } : {}),
        browserContext: contexts.get(actorId),
        baseURL,
        environment,
        values,
        resources,
        stepIndex: index,
        downloadsDir: path.join(path.dirname(evidenceFile), 'downloads'),
      }), index + 1);
      actionResults.push({ ...redact(result || {}), index, action: action.action, execution_status: 'passed',
        action_revision: require('./common').hashDefinition(action) });
      logStep(index,{phase:'completed',action:action.action,result:redact(result || {})});
      updateCheckpoint(runFile, { caseId: testCase.case_id, attemptId, checkpoint: 'action_dispatched', stepIndex: index });
      if (action.action === 'screenshot' || action.screenshot || action.action.startsWith('expect-')) {
        if (action.action !== 'screenshot') await measure('evidence.persist', () => page.screenshot({ path: stepFile, fullPage: true }));
        rememberScreenshot(stepFile,index,'step');
      }
      updateCheckpoint(runFile, { caseId: testCase.case_id, attemptId, checkpoint: 'effect_confirmed', stepIndex: index });
    }
    if (boundary === actions.length) {
      executionPhase = 'page-ready';
      await waitForPageReady(preflightPage(), { checks: testCase.metadata.context_requirements }, values);
    }
    let relativeEvidence = evidence.at(-1) || null;
    if (activePage) {
      const finalFile=screenshotFile('final');
      await measure('evidence.persist', () => activePage.screenshot({path:finalFile,fullPage:true}));
      relativeEvidence=rememberScreenshot(finalFile,actions.length-1,'final');
    }
    await finishResources();
    finishAttempt(runFile, {
      caseId: testCase.case_id,
      attemptId,
      outcome: 'PASS',
      actual: { message: 'All actions completed successfully', action_results: actionResults, step_evidence:stepEvidence, business_resources:resourceResult,
        design_resources:designResourceCheck,design_steps:designResults(),
        case_revision: require('./business-verification').caseRevision(testCase) },
      evidence,
    });
    passed = true;
    return { case_id: testCase.case_id, outcome: 'PASS', attempt_id: attemptId, evidence: relativeEvidence, evidence_files:evidence, action_results: actionResults };
  } catch (error) {
    const failurePhase = resourceFinishStarted ? 'cleanup' : executionPhase;
    logStep(failedStep,{phase:'failed',failure_phase:failurePhase,error:error.message});
    let relativeEvidence = null;
    try {
      if (activePage) {
        const failureFile=screenshotFile('failure');
        await activePage.screenshot({ path: failureFile, fullPage: true });
        relativeEvidence = rememberScreenshot(failureFile,failedStep,'failure');
      }
    } catch {}
    try {
      if (activePage) {
        const file = evidenceFile.replace(/\.png$/, '.failure.json');
        require('./common').writeDocument(file, await require('./failure-evidence').captureFailure(activePage, routes));
        evidence.push(path.relative(ROOT, file).replaceAll(path.sep, '/'));
      }
    } catch {}
    let cleanupError;
    try { await finishResources(); } catch (failure) { cleanupError = failure.message; }
    if (resources && !resourceResult) resourceResult = require('./business-resources').resourceSummary(resources.file);
    finishAttempt(runFile, {
      caseId: testCase.case_id,
      attemptId,
      outcome: error.message.startsWith('ASSERTION_FAILED') ? 'FAIL' : 'ERROR',
      actual: redact({ message:error.message, failed_step:failurePhase === 'cleanup' ? undefined : failedStep, failed_action:failurePhase === 'cleanup' ? 'cleanup-resources' : actions[failedStep]?.action, failure_phase:failurePhase, business_resources:resourceResult, cleanup_error:cleanupError, observations:error.observations,
        action_results:actionResults, step_evidence:stepEvidence, comparison:error.comparison,design_resources:designResourceCheck,design_steps:designResults(failurePhase),
        case_revision: require('./business-verification').caseRevision(testCase) }),
      evidence,
    });
    return { case_id: testCase.case_id, outcome: error.message.startsWith('ASSERTION_FAILED') ? 'FAIL' : 'ERROR', attempt_id: attemptId, error: error.message, evidence: relativeEvidence, evidence_files:evidence };
  } finally {
    for (const stop of detach) stop();
    if (!passed || !runBrowser.park(reuseKey, activePage)) await closeContexts(contexts.values());
  }
}

async function executeRunCore(options) {
  return withRunBrowser(runBrowser => executeBatch(options, runBrowser));
}

async function executeBatch(options, runBrowser) {
  require('./runtime-version').runtimeVersion();
  const runFile = require('./output-store').resolve(path.resolve(options.runFile));
  const run = loadRun(runFile);
  const taskFile = require('./output-store').taskFile(run.test_task_id);
  const task = loadTestTask(taskFile);
  const source = resolveCaseSource(task);
  const businessReview = require('./rule-trace').executionReview(source.metadata);
  if (businessReview.blocked && !options.dryRun) throw new Error(`RULE_TRACE_REVIEW_REQUIRED: ${JSON.stringify(businessReview)}`);
  const selected = selectCases(source, task.selection).filter((item) => !options.caseId || item.case_id === options.caseId);
  if (selected.length === 0) throw new Error('NO_CASES_SELECTED');
  const { planBatch, executeBatchPlan } = require('./case-batch');
  const waves = planBatch(selected, { concurrency: options.concurrency,
    shared: Boolean(task.data_fixtures?.length || task.data_refs?.length) });
  if (!options.dryRun && (run.cursor?.reconcile_required || run.status === 'interrupted' ||
      Object.values(run.results).some(r => r.attempts.some(a => !a.completed_at)))) {
    throw Error('RUN_RECONCILIATION_REQUIRED');
  }
  // Validate the entire requested batch before any fixture or business write.
  if (!options.dryRun) for (const testCase of selected) {
    require('./check-planner').verifySampleDate(testCase,task);
    require('./design-resources').verifyResources(testCase,{environmentRef:task.environment_ref});
    const issues = [...executableIssues(testCase), ...actionValidationIssues(testCase.actions || [])];
    if (issues.length) throw new Error(`CASE_NOT_EXECUTABLE: ${testCase.case_id}: ${issues.join(', ')}`);
    const disposition = task.case_dispositions?.[testCase.case_id]?.disposition;
    if (disposition && disposition !== 'selected') throw new Error(`CASE_NOT_EXECUTABLE_DISPOSITION: ${testCase.case_id}`);
  }
  const environment = environmentConfig(task.environment_ref);
  const dataIssue = selected.some(c => c.actions?.some(a => a.action === 'assert-data'))
    ? require('./data-assertion').accessIssue(task, run, environment) : null;
  if (dataIssue && !options.dryRun) throw Error(dataIssue);
  if (environment.market_admin_from_env && options.baseURL &&
      new URL(options.baseURL).origin !== new URL(environment.baseURL).origin) {
    throw Error('MARKET_ORIGIN_MISMATCH');
  }
  const sessions = await verifyConfiguredSessions(task, environment, runBrowser);
  for (const testCase of selected) if (testCase.actions.some(a => a.created_resource)) {
    const { policy } = require('./business-resources').resourcePolicy(environment);
    for (const action of testCase.actions.filter(a => a.created_resource)) if (!policy.kinds.includes(action.created_resource.kind)) throw new Error('RESOURCE_KIND_NOT_ALLOWED');
  }
  if (task.data_fixtures?.length) {
    const { hashDefinition } = require('./common');
    const { taskDefinition } = require('./test-task-state');
    if (hashDefinition(taskDefinition(task)) !== task.definition_revision || task.definition_revision !== run.test_task_revision) throw new Error('FIXTURE_TASK_REVISION_CHANGED');
    if (!['planned', 'running'].includes(run.status) || run.cursor?.reconcile_required) throw new Error('FIXTURE_RUN_NOT_READY');
    fixturePlan({ ...task, execution_policy: run.execution_policy }, environment);
    fixturePlan(task, environment);
  }
  const results = [];
  const executeCases = async (fixtureValues = {}) => {
    if (options.dryRun) for (const testCase of selected) {
      const issues = [...executableIssues(testCase), ...actionValidationIssues(testCase.actions || [])];
      if (dataIssue && testCase.actions?.some(a => a.action === 'assert-data')) issues.push(dataIssue);
      try { require('./check-planner').verifySampleDate(testCase,task); }
      catch (error) { issues.push(error.message); }
      try { require('./design-resources').verifyResources(testCase,{environmentRef:task.environment_ref}); }
      catch (error) { issues.push(error.message); }
      results.push({
        case_id: testCase.case_id,
        executable: issues.length === 0,
        issues,
        capabilities: actionCapabilities(testCase.actions),
        action_count: testCase.actions.length,
      });
    }
    if (options.dryRun) return results;
    const outcomes = await executeBatchPlan(waves, testCase => executeCase({
      task,
      runFile,
      run: loadRun(runFile),
      testCase,
      baseURL: options.baseURL || environment.baseURL,
      sessions,
      runBrowser,
      environment,
      fixtureValues,
    }), (testCase, deps) => {
      const caseId = testCase.case_id;
      const {attempt} = startAttempt(runFile, {caseId});
      const actual = {message: 'DEPENDENCY_NOT_PASSED', dependencies: deps};
      finishAttempt(runFile, {caseId, attemptId:attempt.attempt_id, outcome:'BLOCKED', actual});
      return {case_id:caseId, attempt_id:attempt.attempt_id, outcome:'BLOCKED', actual};
    });
    results.push(...selected.map(c => outcomes.get(c.case_id)));
    return results;
  };
  let fixture = null;
  if (options.dryRun) await executeCases();
  else {
    const directory = path.join(path.dirname(runFile), 'test-data');
    if (task.data_fixtures?.length) recordRunFixtures(runFile, { status: 'preparing', directory });
    try {
      const wrapped = await withTaskFixtures({ task, environment, connect: options.fixtureConnect,
        manifestDirectory: directory, runId: run.run_id, execute: executeCases });
      fixture = wrapped.fixture;
      if (fixture) recordRunFixtures(runFile, fixture);
    } catch (error) {
      if (task.data_fixtures?.length) recordRunFixtures(runFile, { status: 'error', directory });
      throw error;
    }
  }
  const finalRun = !options.dryRun ? completeRun(runFile, { allowPartial: true }) : null;
  return { run_id: run.run_id, dry_run: Boolean(options.dryRun), business_review:businessReview, results, data_fixtures: fixture,
    ...(finalRun ? { status: finalRun.status, summary: finalRun.summary } : {}),
    ...(options.dryRun ? { batch_plan: waves.map(w => w.map(({c}) => c.case_id)),
      fixture_plan: task.data_fixtures?.map((f) => ({ id: f.id, table: f.table, rows: f.rows.length })) || [] } : {}) };
}

function actionStage({ action, method, performance_stage }) {
  if (DIRECT_DB_WRITE_ACTIONS.has(action)) return 'data.write';
  if (['db-query','assert-data'].includes(action)) return 'data.readback';
  if (action === 'screenshot') return 'evidence.persist';
  if (action === 'goto' || action === 'goto-system') return 'ui.navigation';
  if (action === 'wait' || action === 'wait-for-state' || performance_stage === 'result.wait') return 'result.wait';
  if (action === 'api-request') return /^(get|head|options)$/i.test(method || 'GET') ? 'api.read' : 'business.trigger';
  return performance_stage === 'business.trigger' ? 'business.trigger' : 'ui.action';
}

async function executeRun(options) {
  let result;
  try {
    const dir = path.dirname(require('./output-store').resolve(path.resolve(options.runFile)));
    result = options.dryRun ? await executeRunCore(options) : await require('./tool-execution').withToolBatch(dir,
      () => measure('run.execution', () => executeRunCore(options)), {refreshRequirement:false});
    return result;
  } finally {
    if (!options.dryRun) {
      try {
        const delivery = await require('./dingtalk-report').finishRun(path.resolve(options.runFile),{deferNotification:options.deferNotification===true});
        if (result) Object.assign(result, delivery);
      } catch {
        if (result) result.report_error = 'RUN_REPORT_GENERATION_FAILED';
      }
    }
  }
}

module.exports = {
  environmentConfig,
  executeRun,
  executeCase,
  performAction,
  actionCapabilities,
  actionValidationIssues,
  assertApiResponse,
  assertDatabaseResult,
  assertDatabaseWriteResult,
  resolveTemplates,
  runtimeValues,
  performGotoSystem,
  systemTargetUrl,
  performTableAction,
  performFileAction,
  assertDownloadedFile,
};
