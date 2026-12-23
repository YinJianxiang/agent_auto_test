'use strict';

const fs = require('node:fs');
const path = require('node:path');
const XLSX = require('xlsx');
const { waitForCondition } = require('./ui-wait');

const BUSINESS_ACTIONS = new Set([
  'expect-remote-options',
  'ensure-authenticated-entry', 'handoff-to-system', 'reload', 'inspect-table', 'set-date-range',
  'assert-all-table-dates-in-range', 'remote-select', 'assert-three-table-filter-linkage',
  'assert-all-rows', 'assert-column-range', 'expect-message', 'assert-query-result-unchanged',
  'assert-row', 'assert-linked-row', 'assert-empty', 'expect-table-column', 'expect-table-column-absent',
  'capture-network-response', 'compare-table-with-response', 'click-section-button', 'capture-download',
  'inspect-workbook', 'mock-network', 'mock-network-delay', 'expect-recoverable-error',
  'expect-loading-closed', 'expect-count', 'expect-enabled', 'expect-no-dialog', 'expect-no-text',
  'expect-page-operable',
]);

function normalize(value) { return String(value ?? '').replace(/\s+/g, ' ').trim(); }
function meaningful(value) { return value && !/^\?+(?:\/\?+)?(?: ID)?$/.test(value); }

function locatorFor(page, selector, action = {}) {
  if (!selector) return page.locator('body');
  if (typeof selector === 'string') return page.locator(selector);
  if (selector.frame) return locatorFor(page.frameLocator(selector.frame), { ...selector, frame: undefined }, action);
  if (selector.testid) return page.getByTestId(selector.testid);
  if (selector.catalog) throw new Error('CONTROL_REFERENCE_NOT_RESOLVED');
  if (selector.css) {
    let loc = page.locator(selector.css);
    if (selector.has_text) loc = loc.filter({ hasText: selector.has_text });
    if (selector.index !== undefined) loc = loc.nth(Number(selector.index));
    return loc;
  }
  if (selector.placeholder) return page.getByPlaceholder(selector.placeholder, { exact: selector.exact !== false });
  if (selector.role === 'group') {
    const group = page.locator('.filter-item').filter({ hasText: selector.name }).first();
    let child = selector.child_role === 'spinbutton' ? group.locator('input[type="number"]') : group.getByRole(selector.child_role || 'textbox');
    if (selector.index !== undefined) child = child.nth(Number(selector.index));
    return child;
  }
  if (selector.role) {
    let loc = page.getByRole(selector.role, selector.name === undefined ? {} : { name: selector.name, exact: selector.exact });
    if (selector.index !== undefined) loc = loc.nth(Number(selector.index));
    return loc;
  }
  if (selector.label !== undefined) {
    if (meaningful(selector.label)) {
      const group = page.locator('.filter-item').filter({ hasText: selector.label }).first();
      return group.locator(selector.input_css || 'input').first();
    }
    if (action.search !== undefined || String(action.value || '').includes('<script') || String(action.value || '').length > 100) return page.getByPlaceholder('请输入剧ID或名称');
    if (action.option === '广州-自投') return page.getByPlaceholder('请选择投放组');
    if (action.option) return page.getByPlaceholder('请选择短剧类型');
  }
  throw new Error(`UNSUPPORTED_SELECTOR: ${JSON.stringify(selector)}`);
}

function sectionFor(page, title) { return page.locator('.process-section').filter({ has: page.locator('.module-title', { hasText: title }) }).first(); }
async function headersOf(section) { return (await section.locator('thead th').allInnerTexts()).map(normalize).filter(Boolean); }
async function rowsOf(section) {
  const headerKeys = await section.locator('thead th').evaluateAll((elements) => elements.map((e) => (e.className.match(/el-table_\d+_column_\d+/) || [''])[0]));
  const rawRows = await section.locator('tbody tr').evaluateAll((rows) => rows.map((row) => [...row.querySelectorAll('td')].map((cell) => ({
    key: (cell.className.match(/el-table_\d+_column_\d+/) || [''])[0], text: cell.innerText, rowspan: Number(cell.rowSpan || 1),
  }))));
  const spans = new Map(); const out = [];
  for (const cells of rawRows) {
    const values = Array(headerKeys.length).fill('');
    for (const [key, span] of spans) { const index=headerKeys.indexOf(key); if(index>=0) values[index]=span.value; span.left -= 1; if(span.left<=0) spans.delete(key); }
    for (const cell of cells) { const index=headerKeys.indexOf(cell.key); if(index>=0) values[index]=normalize(cell.text); if(cell.rowspan>1) spans.set(cell.key,{value:normalize(cell.text),left:cell.rowspan-1}); }
    out.push(values);
  }
  return out;
}
async function snapshotAll(page) {
  const out = {};
  for (const title of ['选剧&素材生产','测剧','追剧']) { const s=sectionFor(page,title); out[title]={headers:await headersOf(s),rows:await rowsOf(s)}; }
  return out;
}
function numberOf(value) { const n=Number(String(value ?? '').replace(/[,\s%]/g,'')); return Number.isFinite(n)?n:null; }
function fieldHeader(key) { return ({book_id:'剧 ID',book_name:'剧名称',drama_type:'短剧类型',deploy_group:'投放组'})[key] || key; }
function rowMatches(row, headers, predicate) {
  return Object.entries(predicate).every(([key, expected]) => {
    const idx=headers.indexOf(fieldHeader(key)); if(idx<0) return false; const actual=row[idx];
    if (expected && typeof expected === 'object') { const n=numberOf(actual); return n!==null && (expected.lte===undefined||n<=expected.lte) && (expected.gte===undefined||n>=expected.gte); }
    return normalize(actual)===normalize(expected);
  });
}
async function waitSettled(page, timeout=15000) {
  const masks = page.locator('.el-loading-mask:visible');
  await waitForCondition(async () => (await masks.count()) === 0, {
    timeout, stable: Math.min(300, timeout / 2),
    message: 'UI_WAIT_TIMEOUT: loading masks did not remain hidden',
  });
}
async function chooseOption(page, action, remote=false) {
  const input=locatorFor(page,action.selector,action); await input.click();
  if(remote) await input.fill(String(action.search));
  const option=page.locator('.el-select-dropdown:not([style*="display: none"]) .el-select-dropdown__item').filter({hasText:action.option}).last();
  await option.waitFor({state:'visible',timeout:action.timeout_ms || 15000}).catch(()=>{throw new Error(`ASSERTION_FAILED: option ${action.option} is not visible`);});
  const selectedText = await option.innerText();
  await option.click();
  // Multi-select keeps the popup open; close it before subsequent outside clicks.
  await input.press('Escape');
  return { type: action.action, search: action.search, selected_text: selectedText };
}
async function setDateRange(page, action) {
  const [start,end]=action.value; const sp=action.selector?.start_placeholder||'开始日期'; const ep=action.selector?.end_placeholder||'结束日期';
  const startInput=action.selector?.start_css?page.locator(action.selector.start_css):page.getByPlaceholder(sp);
  const endInput=action.selector?.end_css?page.locator(action.selector.end_css):page.getByPlaceholder(ep);
  if (action.mode === 'calendar') {
    await startInput.click();
    for (const date of [start, end]) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error('INVALID_CALENDAR_DATE');
      const [year, month, day] = date.split('-').map(Number);
      const panel = page.locator('.el-date-range-picker:visible .el-date-range-picker__content')
        .filter({ hasText: new RegExp(`${year}\\s*年\\s*${month}\\s*月`) });
      const cell = panel.locator('td.available:not(.prev-month):not(.next-month):not(.disabled)')
        .filter({ hasText: new RegExp(`^\\s*${day}\\s*$`) });
      await cell.waitFor({ state: 'visible' });
      if (await cell.count() !== 1) throw new Error('CALENDAR_DATE_NOT_UNIQUE');
      await cell.click();
    }
    if (await startInput.inputValue() !== start || await endInput.inputValue() !== end) {
      throw new Error('ASSERTION_FAILED: calendar did not retain requested dates');
    }
    return;
  }
  for(const [input,val] of [[startInput,start],[endInput,end]]){await input.evaluate(e=>e.removeAttribute('readonly')); await input.fill(String(val)); await input.dispatchEvent('change');}
  await page.keyboard.press('Escape').catch(()=>{});
}
function responseData(body){ if(Array.isArray(body)) return body; if(Array.isArray(body?.data)) return body.data; return []; }
function apiKey(row){ return normalize(row.bookId ?? row.book_id ?? row['剧 ID']); }
async function compareResponse(page, action, context){
  const captured=context.values.__capturedResponse; if(!captured) throw new Error('NETWORK_RESPONSE_NOT_CAPTURED');
  const response=await captured.promise; const body=await response.json(); await waitSettled(page, action.timeout_ms ?? action.timeout); const apiRows=responseData(body); const sec=sectionFor(page,action.table); const headers=await headersOf(sec); const rows=await rowsOf(sec);
  if(rows.length!==apiRows.length) throw new Error(`ASSERTION_FAILED: table row count ${rows.length} != API ${apiRows.length}`);
  const idx=headers.indexOf('剧 ID'); const tableKeys=rows.map(r=>normalize(r[idx])); const apiKeys=apiRows.map(apiKey);
  if(tableKeys.join('|')!==apiKeys.join('|')) throw new Error('ASSERTION_FAILED: table primary keys differ from API response');
  return {type:'compare-table-with-response',table:action.table,row_count:rows.length,status:response.status()};
}
function locateHeaderRow(rows, expected){let best=0,bestScore=-1;for(let i=0;i<Math.min(rows.length,12);i++){const vals=rows[i].map(normalize);const score=expected.filter(h=>vals.includes(h)).length;if(score>bestScore){best=i;bestScore=score;}}return best;}
async function inspectWorkbook(page,action,context){
  const file=context.values.__download?.path; if(!file||!fs.existsSync(file)) throw new Error('DOWNLOADED_FILE_NOT_FOUND');
  if(action.mode==='download'){if(fs.statSync(file).size<=0) throw new Error('ASSERTION_FAILED: downloaded file is empty');return {type:'inspect-workbook',file,bytes:fs.statSync(file).size};}
  const wb=XLSX.readFile(file,{raw:true,cellDates:true});const raw=XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]],{header:1,defval:null,raw:true});
  const sec=sectionFor(page,action.compare_with_table), expected=await headersOf(sec), pageRows=await rowsOf(sec), hi=locateHeaderRow(raw,expected), actualHeaders=(raw[hi]||[]).map(normalize);
  for(const h of expected) if(!actualHeaders.includes(h)) throw new Error(`ASSERTION_FAILED: exported header missing ${h}`);
  if(action.mode==='headers') return {type:'inspect-workbook',file,headers:actualHeaders};
  const data=raw.slice(hi+1).filter(r=>r.some(v=>v!==null&&v!==''));
  if(data.length!==pageRows.length) throw new Error(`ASSERTION_FAILED: exported rows ${data.length} != page rows ${pageRows.length}`);
  const idCol=actualHeaders.indexOf('剧 ID'), pageId=expected.indexOf('剧 ID');
  if(idCol>=0&&pageId>=0&&data.map(r=>normalize(r[idCol])).join('|')!==pageRows.map(r=>normalize(r[pageId])).join('|')) throw new Error('ASSERTION_FAILED: exported primary keys differ from page');
  if(action.assert_numeric_cells){
    const metricCols=actualHeaders.map((h,i)=>({h,i})).filter(x=>!/投放组|日期|剧 ID|剧名称|短剧类型|负责人/.test(x.h));
    for(const {h,i} of metricCols) for(const row of data) if(row[i]!==null&&row[i]!==''&&typeof row[i]!=='number') throw new Error(`ASSERTION_FAILED: exported ${h} contains text value ${row[i]}`);
  }
  return {type:'inspect-workbook',file,row_count:data.length};
}

async function performBusinessAction(page, action, context) {
  switch(action.action){
    case 'expect-remote-options': {
      const input = locatorFor(page,action.selector,action);
      await input.click();
      const observed = [];
      const listener = request => {
        if (observed.length >= 8) return;
        try {
          const body = request.postDataJSON();
          if (body && JSON.stringify(body).includes(String(action.search))) observed.push({path:new URL(request.url()).pathname,fields:Object.keys(body)});
        } catch {}
      };
      page.on('request',listener);
      let response;
      try { [response] = await Promise.all([
        page.waitForResponse(r => {
          if (!new URL(r.url()).pathname.endsWith(action.response_path_suffix)) return false;
          try { return String(r.request().postDataJSON()?.[action.search_field]) === String(action.search); } catch { return false; }
        },{timeout:action.timeout_ms || 15000}),
        input.fill(String(action.search)),
      ]); } catch(error) {
        error.message += `; matching-search requests: ${JSON.stringify(observed)}`;
        throw error;
      } finally {page.off('request',listener);}
      const body = await response.json();
      if (!response.ok() || body.code !== 200 || !Array.isArray(body.data)) throw new Error('ASSERTION_FAILED: remote lookup did not return a successful list');
      if (body.data.some(item => item[action.id_field] === undefined || item[action.id_field] === null)) throw new Error('ASSERTION_FAILED: remote option missing ID');
      const ids = body.data.map(item=>String(item[action.id_field]));
      for (const id of action.present || []) if (!ids.includes(String(id))) throw new Error(`ASSERTION_FAILED: remote option missing ${id}`);
      for (const id of action.absent || []) if (ids.includes(String(id))) throw new Error(`ASSERTION_FAILED: unexpected remote option ${id}`);
      await input.press('Escape');
      return {type:action.action,search:action.search,option_ids:ids,present:action.present || [],absent:action.absent || []};
    }
    case 'ensure-authenticated-entry': await page.goto(action.url,{waitUntil:'domcontentloaded',timeout:30000}); if(action.selector && !(await locatorFor(page,action.selector,action).isVisible().catch(()=>false))) throw new Error('ASSERTION_FAILED: authenticated entry is not available'); return {type:action.action,url:page.url()};
    case 'handoff-to-system': { const p=context.environment.systems?.[action.system]; if(!p) throw new Error(`SYSTEM_PROFILE_NOT_FOUND: ${action.system}`); await page.goto(p.baseURL,{waitUntil:'domcontentloaded',timeout:60000}); await waitSettled(page, action.timeout_ms ?? action.timeout); if(action.path){const hash=String(action.path).startsWith('#')?String(action.path):`#${action.path}`;await page.evaluate((value)=>{location.hash=value;},hash);} await page.locator('.process-section').first().waitFor({state:'visible',timeout:30000}); return {type:action.action,url:page.url()}; }
    case 'reload': await page.reload({waitUntil:'domcontentloaded',timeout:30000}); await waitSettled(page, action.timeout_ms ?? action.timeout); return null;
    case 'set-date-range': await setDateRange(page,action); return null;
    case 'inspect-table': {const s=locatorFor(page,action.selector,action);const h=await headersOf(s),r=await rowsOf(s),empty=await s.locator(action.stable_children?.empty||'.el-table__empty-text').isVisible().catch(()=>false);if(!h.length)throw new Error('ASSERTION_FAILED: table headers are missing');if(action.mode==='row-format'&&!r.length)throw new Error('ASSERTION_FAILED: expected table rows but none found');if(action.mode==='row-format'&&r.some(x=>x.length<h.length))throw new Error('ASSERTION_FAILED: table row format does not match headers');if(action.mode==='empty-state'&&!r.length&&!empty)throw new Error('ASSERTION_FAILED: neither rows nor empty state is rendered');return{type:action.action,headers:h,row_count:r.length,empty,...(action.captureRows ? {rows:r,evidence_kind:'observation-not-business-acceptance'} : {})};}
    case 'assert-all-table-dates-in-range': {await waitSettled(page);const [min,max]=action.value;const snap=await snapshotAll(page);for(const [t,v] of Object.entries(snap)){const i=v.headers.indexOf('日期');for(const r of v.rows)if(i>=0&&(r[i]<min||r[i]>max))throw new Error(`ASSERTION_FAILED: ${t} date ${r[i]} outside range`);}return null;}
    case 'remote-select': return chooseOption(page,action,true);
    case 'assert-three-table-filter-linkage': {
      let actual;
      await waitForCondition(async () => {
        const snap = await snapshotAll(page);
        actual = Object.values(snap).map(v => v.rows.length);
        return actual.length === action.expected_rows.length && actual.every((v,i) => v === Number(action.expected_rows[i]));
      }, { timeout: action.timeout_ms ?? action.timeout, interval: 200,
        message: () => `ASSERTION_FAILED: linked row counts ${actual} != ${action.expected_rows}` });
      return {type:action.action,row_counts:actual};
    }
    case 'assert-all-rows': {await waitSettled(page);const snap=await snapshotAll(page);for(const [t,v] of Object.entries(snap))for(const r of v.rows)if(!rowMatches(r,v.headers,action.predicate))throw new Error(`ASSERTION_FAILED: ${t} contains a row that does not match filter`);return null;}
    case 'assert-column-range': {await waitSettled(page);const s=sectionFor(page,action.table),h=await headersOf(s),rows=await rowsOf(s),i=h.indexOf(action.column);if(i<0)throw new Error(`ASSERTION_FAILED: column ${action.column} missing`);for(const r of rows){const n=numberOf(r[i]);if(n===null||(action.min!==null&&action.min!==undefined&&n<Number(action.min))||(action.max!==null&&action.max!==undefined&&n>Number(action.max)))throw new Error(`ASSERTION_FAILED: ${action.column} value ${r[i]} outside range`);}return null;}
    case 'expect-message': {
      const body = page.locator('body');
      await waitForCondition(async timeout => (await body.innerText({ timeout })).includes(action.text), {
        timeout: action.timeout_ms ?? action.timeout, message: `ASSERTION_FAILED: message ${action.text} not found`,
      });
      return null;
    }
    case 'assert-query-result-unchanged': {await waitSettled(page);const now=await snapshotAll(page);if(JSON.stringify(now)!==JSON.stringify(context.values.__beforeQuery))throw new Error('ASSERTION_FAILED: query result changed after invalid input');return null;}
    case 'assert-row': {await waitSettled(page);const s=sectionFor(page,action.table),h=await headersOf(s),rows=await rowsOf(s);if(!rows.some(r=>rowMatches(r,h,action.predicate)))throw new Error('ASSERTION_FAILED: expected row not found');return null;}
    case 'assert-linked-row': {const target=sectionFor(page,action.table),th=await headersOf(target),tr=await rowsOf(target),source=sectionFor(page,'测剧'),sh=await headersOf(source),sr=await rowsOf(source);const keys=action.keys.map(fieldHeader);for(const r of tr){const sig=keys.map(k=>r[th.indexOf(k)]).join('|');if(!sr.some(x=>keys.map(k=>x[sh.indexOf(k)]).join('|')===sig))throw new Error(`ASSERTION_FAILED: linked row ${sig} not found`);}return null;}
    case 'assert-empty': {const loc=locatorFor(page,action.selector,action);for(let i=0;i<await loc.count();i++)if(await loc.nth(i).inputValue())throw new Error('ASSERTION_FAILED: expected empty input');return null;}
    case 'expect-table-column': for(const t of action.tables)if(!(await headersOf(sectionFor(page,t))).includes(action.column))throw new Error(`ASSERTION_FAILED: ${t} missing ${action.column}`);return null;
    case 'expect-table-column-absent': for(const t of action.tables)if((await headersOf(sectionFor(page,t))).includes(action.column))throw new Error(`ASSERTION_FAILED: ${t} unexpectedly contains ${action.column}`);return null;
    case 'capture-network-response': context.values.__capturedResponse={url:action.url,promise:page.waitForResponse(r=>r.url().includes(action.url),{timeout:30000})};return null;
    case 'compare-table-with-response': return compareResponse(page,action,context);
    case 'click-section-button': {context.values.__downloadPromise=page.waitForEvent('download',{timeout:30000});await sectionFor(page,action.section).getByRole('button',{name:action.button,exact:true}).click();return null;}
    case 'capture-download': {const d=await context.values.__downloadPromise;const suggested=d.suggestedFilename();if(action.extension&&path.extname(suggested).toLowerCase()!==action.extension.toLowerCase())throw new Error(`ASSERTION_FAILED: download extension is not ${action.extension}`);const dir=context.downloadsDir;fs.mkdirSync(dir,{recursive:true});const file=path.join(dir,suggested);await d.saveAs(file);context.values.__download={path:file,name:suggested};return{type:action.action,path:file};}
    case 'inspect-workbook': return inspectWorkbook(page,action,context);
    case 'mock-network': for(const u of action.urls)await page.route(`**${u}**`,r=>r.fulfill({status:action.status||500,contentType:'application/json',body:JSON.stringify({code:action.status||500,message:'mock error',data:[]})}),{times:1});return null;
    case 'mock-network-delay': for(const u of action.urls)await page.route(`**${u}**`,async r=>{await new Promise(res=>setTimeout(res,action.delay_ms));await r.fulfill({status:504,contentType:'application/json',body:JSON.stringify({code:504,message:'timeout',data:[]})});},{times:1});return null;
    case 'expect-loading-closed': await waitSettled(page, action.timeout_ms ?? action.timeout ?? 45000);return null;
    case 'expect-recoverable-error': {await waitSettled(page, action.timeout_ms ?? action.timeout);const body=await page.locator('body').innerText();if(/SQLSyntax|SQLException|syntax error|数据库异常/i.test(body))throw new Error('ASSERTION_FAILED: fatal backend error leaked to page');if(!(await page.getByRole('button',{name:'查询',exact:true}).isEnabled()))throw new Error('ASSERTION_FAILED: page is not recoverable');return null;}
    case 'expect-count': {
      const locator=locatorFor(page,action.selector,action),wanted=Number(action.value);
      let n;
      await waitForCondition(async () => { n=await locator.count(); return n===wanted; }, {
        timeout: Number(action.timeout_ms ?? action.timeout ?? 3000), interval: 100,
        message: () => `ASSERTION_FAILED: count ${n} != ${action.value}`,
      });
      return null;
    }
    case 'expect-enabled': if(!(await locatorFor(page,action.selector,action).isEnabled()))throw new Error('ASSERTION_FAILED: element is disabled');return null;
    case 'expect-no-dialog': if(await page.getByRole('dialog').isVisible().catch(()=>false))throw new Error('ASSERTION_FAILED: unexpected dialog visible');return null;
    case 'expect-no-text': {const body=await page.locator('body').innerText();if(new RegExp(action.regex,'i').test(body))throw new Error('ASSERTION_FAILED: forbidden error text found');return null;}
    case 'expect-page-operable': if(!(await locatorFor(page,action.selector,action).isEnabled()))throw new Error('ASSERTION_FAILED: page control is not operable');return null;
    default:return undefined;
  }
}

module.exports={BUSINESS_ACTIONS,locatorFor,performBusinessAction,snapshotAll,waitSettled,headersOf,rowsOf};
