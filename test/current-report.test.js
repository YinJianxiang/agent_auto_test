'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { configure, append, syncRun, expectedRevision, directory } = require('../tools/current-report');
const { writeDocument, readDocument, sha256File } = require('../tools/common');

test('partial regressions merge by execution time, retain history and invalidate changed expectations', () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'current-report-'));
  try {
    const cases = [{case_id:'A',expected:'one'},{case_id:'B',expected:'two'},{case_id:'C',expected:'three'}];
    configure({group:'req',cases,task_ids:['T']},base);
    const runFile = path.join(base,'run.json');
    function sync(id,time,results) {
      const run={run_id:id,test_task_id:'T',updated_at:time,results};
      writeDocument(runFile,run);
      return syncRun(runFile,run,{}, {cases},base);
    }
    const attempt=(outcome,time)=>({attempts:[{outcome,completed_at:time,actual:'observed',evidence_mode:'live'}]});
    sync('first','2026-01-01T00:00:00Z',{A:attempt('FAIL','2026-01-01T00:00:00Z'),B:attempt('PASS','2026-01-01T00:00:00Z')});
    sync('second','2026-01-02T00:00:00Z',{A:attempt('PASS','2026-01-02T00:00:00Z'),B:{attempts:[{}]}});
    // Regenerating an older report must not roll back the regression result.
    const output=sync('first','2026-01-01T00:00:00Z',{A:attempt('FAIL','2026-01-01T00:00:00Z'),B:attempt('PASS','2026-01-01T00:00:00Z')});
    let state=readDocument(output.state_file);
    assert.deepEqual(state.counts,{PASS:2,NOT_RUN:1});
    assert.equal(state.history.length,2);
    cases[0].expected='changed';
    configure({group:'req',cases},base);
    state=readDocument(output.state_file);
    assert.equal(state.cases[0].status,'NEEDS_RETEST');
    assert.equal(state.cases[0].latest.status,'PASS');
    assert.equal(state.cases[2].status,'NOT_RUN');
    assert.throws(()=>append('req',{source:'review',observed_at:'2026-01-03T00:00:00Z',cases:[]},base),/EVIDENCE_REQUIRED/);
    const evidence={file:runFile,sha256:sha256File(runFile)};
    append('req',{source:'explicit-review',observed_at:'2026-01-03T00:00:00Z',evidence:[evidence],cases:[{case_id:'A',expected_revision:expectedRevision(cases[0]),status:'PASS_REEVALUATED',kind:'historical-evidence-review',actual:'reviewed original evidence'}]},base);
    assert.equal(readDocument(output.state_file).cases[0].status,'PASS_REEVALUATED');
    fs.appendFileSync(runFile,' ');
    assert.throws(()=>append('req',{source:'changed',observed_at:'2026-01-04T00:00:00Z',evidence:[evidence],cases:[]},base),/EVIDENCE_CHANGED/);
    assert.equal(fs.readdirSync(path.join(directory('req',base),'events')).length,3);
  } finally { fs.rmSync(base,{recursive:true,force:true}); }
});

test('explicit bindings isolate requirements, reject unknown cases and concurrent writes', () => {
  const base=fs.mkdtempSync(path.join(os.tmpdir(),'current-report-isolation-'));
  try {
    const cases=[{case_id:'same-id',expected:'expected'}];
    configure({group:'one',cases,task_ids:['one-task']},base);
    configure({group:'two',cases,task_ids:['two-task']},base);
    const file=path.join(base,'evidence.json');
    writeDocument(file,{actual:'read-only evidence'});
    const event={source:'review',observed_at:'2026-01-01T00:00:00Z',evidence:[{file,sha256:sha256File(file)}],cases:[{case_id:'same-id',expected_revision:expectedRevision(cases[0]),status:'FAIL',kind:'historical-evidence-review'}]};
    append('one',event,base);
    assert.equal(readDocument(path.join(directory('two',base),'current.json')).cases[0].status,'NOT_RUN');
    assert.throws(()=>append('one',{...event,cases:[{...event.cases[0],case_id:'outside'}]},base),/OUTSIDE_INVENTORY/);
    const lock=path.join(directory('one',base),'.lock');
    fs.writeFileSync(lock,'');
    assert.throws(()=>append('one',event,base),/CURRENT_REPORT_BUSY/);
    fs.unlinkSync(lock);
    assert.equal(readDocument(path.join(directory('one',base),'current.json')).cases[0].status,'FAIL');
  } finally { fs.rmSync(base,{recursive:true,force:true}); }
});
