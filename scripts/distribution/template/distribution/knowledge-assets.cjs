'use strict';
const fs = require('node:fs');
const path = require('node:path');

// The engine ships reviewed methods only, never the author's index, case history or experience store.
const modules = ['control', 'batch-creation', 'dashboard', 'material', 'asset', 'ai'];
const methods = ['docs/knowledge.md', 'docs/case-templates/README.md'];
for (const doc of ['batch-creation/README', 'batch-creation/client-gdt-short-drama', 'batch-creation/material-selection-trigger-testing',
  'batch-creation/business-model', 'batch-creation/creation-flow', 'batch-creation/creation-rules',
  'batch-creation/material-allocation', 'batch-creation/platform-differences', 'batch-creation/kuaishou',
  'batch-creation/task-lifecycle', 'batch-creation/result-verification', 'batch-creation/typical-scenarios', 'batch-creation/evidence-map',
  'ai/README', 'ai/ai-testing-and-methods', 'ai/ask-number', 'ai/evaluation', 'ai/execution', 'ai/testing',
  'dashboards/README', 'dashboards/hourly-coverage-testing', 'dashboards/client-key-behavior-metrics',
  'dashboards/bytedance/top-drama', 'other/material-review']) methods.push(`docs/business-knowledge/${doc}.md`);
for (const name of modules) {
  methods.push(`skills/${name}-testing/SKILL.md`, `docs/case-templates/${name}/scenario.md`);
  const refs = name === 'control' ? ['bytedance', 'kuaishou', 'pause-delete'] : ['checks'];
  for (const ref of refs) methods.push(`skills/${name}-testing/references/${ref}.md`);
}

function checkAssets(root, files) {
  function required(file) {
    if (!files.has(file) || !fs.lstatSync(path.join(root, file)).isFile()) throw Error('Missing release asset: ' + file);
  }
  for (const file of [...methods, 'tools/business-knowledge.js', 'tools/experience.js', 'tools/experience-cli.js',
    'tools/knowledge/index.js', 'tools/knowledge/scope.js', 'tools/knowledge/history.js',
    'docs/experience-workflow.md', 'docs/runtime/code-assisted-testing.md', 'ops-tools/catalog.json',
    'ops-tools/market_admin/client.py', 'ops-tools/market_admin/excel.py', 'ops-tools/market_admin/bilibili.py',
    'ops-tools/market_job/xxl_client.py']) required(file);
  const runtime = [...files.keys()].filter(file => /^tools\/(?:knowledge\/[\w-]+|experience[\w-]*)\.js$/.test(file));
  runtime.forEach(required);
  const catalog = JSON.parse(fs.readFileSync(path.join(root, 'ops-tools/catalog.json'), 'utf8'));
  if (!Object.keys(catalog).length) throw Error('Empty operations catalog');
  for (const tool of Object.values(catalog)) {
    if (!/^market_(?:admin|job)\.\w+$/.test(tool.module)) throw Error('Invalid operations module');
    required('ops-tools/' + tool.module.replace('.', '/') + '.py');
    required(tool.guide);
  }
  return { modules, runtimeFiles: runtime.length, operations: Object.keys(catalog).length };
}
module.exports = { methods, modules, checkAssets };
