'use strict';
const fs = require('node:fs');
const path = require('node:path');
const store = require('../tools/output-store');
const { RUNS_ROOT, readDocument } = require('../tools/common');

// A partially migrated project can have both registered and legacy runs.
function* runsFor(prefix) {
  const ids = new Set(Object.keys(store.registry().runs));
  if (fs.existsSync(RUNS_ROOT)) {
    for (const entry of fs.readdirSync(RUNS_ROOT, { withFileTypes: true })) {
      if (entry.isDirectory() && fs.existsSync(path.join(RUNS_ROOT, entry.name, 'run.yaml'))) ids.add(entry.name);
    }
  }
  for (const id of ids) {
    const file = store.runFile(id);
    if (!fs.existsSync(file)) continue;
    const run = readDocument(file);
    if (run.test_task_id?.startsWith(prefix)) yield { file: store.rel(file), run };
  }
}

function reportHistory(prefix, requireCleanup = false) {
  const history = [];
  for (const { file, run } of runsFor(prefix)) {
    if (run.status === 'running') throw Error('Run still active: ' + run.run_id);
    if (requireCleanup && run.data_fixtures && run.data_fixtures.status !== 'cleaned') {
      throw Error('Run cleanup incomplete: ' + run.run_id);
    }
    const task = readDocument(store.taskFile(run.test_task_id));
    history.push({ file, run, task });
  }
  return history.sort((a, b) => a.run.created_at.localeCompare(b.run.created_at));
}

module.exports = { runsFor, reportHistory };
