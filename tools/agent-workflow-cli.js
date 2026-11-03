'use strict';
const flow = require('./agent-workflow');
require('./integrations/tapd').loadEnvFile();
const args = process.argv.slice(2), command = args.shift(), options = {};
for (let i = 0; i < args.length; i++) if (args[i].startsWith('--')) {
  const key=args[i].slice(2);
  if (key==='with-code') options[key]=true;
  else { if (!args[i+1] || args[i+1].startsWith('--')) throw Error('OPTION_VALUE_REQUIRED'); options[key]=args[++i]; }
}
(async () => {
  if (!command || ['help', '--help'].includes(command)) {
    console.log(JSON.stringify({ commands: ['init', 'next', 'record', 'preflight', 'execute'],
      entry: 'npm run agent -- init --url <requirement-url> --title <需求短名>',
      code_assistance: '本地代码配置就绪时 init 加 --with-code；配置路径可用 --code-config 指定，只允许 .test-workbench 内本地文件。',
      skill: 'skills/agent-workflow/SKILL.md', runbook: 'docs/agent-workflow.md',
      note: '新工作流v2强制经验检索审阅及执行后回流；Agent负责指导提取、语义、定位器和诊断，本入口不自带模型客户端。' }, null, 2)); return;
  }
  if (!options.workflow && command === 'init') {
    const item=require('./output-store').requirement({url:options.url,title:options.title || options.goal});
    options.workflow=require('node:path').join(require('./output-store').allocate(require('node:path').join(item.dir,'02-analysis','workflows')),'workflow.json');
  }
  if (!options.workflow) throw Error('WORKFLOW_ARGUMENT_REQUIRED');
  let result;
  if (command === 'init') result = flow.initWorkflow(options.workflow, options);
  else if (command === 'next') result = flow.nextStep(options.workflow);
  else if (command === 'record') result = flow.recordArtifact(options.workflow, options.stage, options.file);
  else if (command === 'preflight') result = await flow.preflightWorkflow(options.workflow);
  else if (command === 'execute') result = await flow.executeWorkflow(options.workflow);
  else throw Error('Use init|next|record|preflight|execute --workflow <file>');
  console.log(JSON.stringify(result, null, 2));
  if (['BUSINESS_COVERAGE_GAPS', 'BLOCKED', 'NEEDS_REVIEW', 'NEEDS_RULE_REVIEW', 'PREFLIGHT_FAILED', 'RECONCILIATION_REQUIRED', 'BUSY_OR_INTERRUPTED'].includes(result.status)) process.exitCode = 1;
  if (command === 'execute' && ['FAIL', 'ERROR', 'BLOCKED'].includes(result.execution_outcome)) process.exitCode = 1;
})().catch(error => { console.log(JSON.stringify({ status: 'BLOCKED', code: error.message.match(/^[A-Z][A-Z0-9_]+/)?.[0] || 'WORKFLOW_COMMAND_FAILED',
  ...(error.message.startsWith('BUSINESS_COVERAGE_GAPS: ') ? { issues: error.message.slice('BUSINESS_COVERAGE_GAPS: '.length).split(',') } : {}),
  instruction: '核对输入、当前阶段和证据；保留现场，不自动重复业务写入。' })); process.exitCode = 1; });
