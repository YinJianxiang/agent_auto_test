'use strict';
const store = require('./output-store');
const flow = require('./agent-workflow');
require('./integrations/tapd').loadEnvFile();
const args = process.argv.slice(2), command = args.shift(), options = {};
for (let i = 0; i < args.length; i++) if (args[i].startsWith('--')) {
  const key=args[i].slice(2);
  if (key==='with-code' || key==='cases-only') options[key]=true;
  else { if (!args[i+1] || args[i+1].startsWith('--')) throw Error('OPTION_VALUE_REQUIRED'); options[key]=args[++i]; }
}
(async () => {
  if (!command || ['help', '--help'].includes(command)) {
    console.log(JSON.stringify({ commands: ['init', 'plan-checks', 'next', 'revise-context', 'delegate-stage', 'record', 'preflight', 'execute', 'execute-local', 'reconcile-dispatch', 'closeout'],
      agent_roles:require('./execution-agent').config(), execution_configuration:'docs/runtime/execution-agents.md',
      entry: 'npm run agent -- init --url <requirement-url> --title <需求短名>',
      generation_review: '生成后由 Agent 按 docs/generation-review.md 独立复核、增量补漏；init --cases-only 只交付完整用例和摘要，不绑定或执行。',
      code_assistance: '本地代码配置就绪时 init 加 --with-code；配置路径可用 --code-config 指定，只允许 .test-workbench 内本地文件。',
      skill: 'skills/agent-workflow/SKILL.md', runbook: 'docs/agent-workflow.md',
      note: '新工作流v4强制准备核验及报告交付收尾；Agent负责语义、定位器和诊断，本入口不自带模型客户端。' }, null, 2)); return;
  }
  if (command !== 'init' && options['cases-only']) throw Error('CASES_ONLY_INIT_ONLY');
  if (!options.workflow && command === 'init') {
    const item = store.requirement({key:options.key, url:options.url, title:options.title || options.goal, category:options.category});
    options.workflow=require('node:path').join(store.allocate(store.area(item,'analysis','workflows')),'workflow.json');
  }
  if (!options.workflow) throw Error('WORKFLOW_ARGUMENT_REQUIRED');
  options.workflow = require('./common').resolveProjectPath(options.workflow);
  let result;
  if (command === 'init') result = flow.initWorkflow(options.workflow, options);
  else if (command === 'plan-checks') result = require('./check-planner').planWorkflow(options.workflow,options.inventory);
  else if (command === 'next') result = flow.nextStep(options.workflow);
  else if (command === 'revise-context') result=flow.reviseContext(options.workflow,require('./common').readDocument(options.file));
  else if (command === 'delegate-stage') result=await require('./stage-agent').dispatch(options.workflow,options.role,options.observation);
  else if (command === 'record') result = flow.recordArtifact(options.workflow, options.stage, options.file,
    options.receipt?require('./common').readDocument(options.receipt):undefined);
  else if (command === 'preflight') result = await flow.preflightWorkflow(options.workflow);
  else if (command === 'execute') {
    const routing=require('./execution-agent').config();
    if(routing.execution==='local') result=await flow.executeWorkflow(options.workflow);
    else {
      if(flow.nextStep(options.workflow).status!=='EXECUTION_READY')throw Error('WORKFLOW_NOT_READY_FOR_EXECUTION');
      const file=require('node:path').resolve(options.workflow);
      const binding=flow.reserveDispatch(file,routing.execution);
      let delegation;
      try {
        delegation=await require('./execution-agent').delegate(file,{binding});
        result={...flow.reconcileDispatch(file,binding.dispatch_id),delegation};
      }catch(error){
        const fs=require('node:fs');
        fs.writeFileSync(binding.packet+'.cancelled',new Date().toISOString());
        const code=/^[A-Z][A-Z0-9_]+$/.test(error.message)?error.message:'AGENT_DISPATCH_INTERRUPTED';
        result={status:'RECONCILIATION_REQUIRED',code,...binding,delegation,
          instruction:'核对本轮 Run、代理进程及写入现场，禁止重放。核对后用 reconcile-dispatch --workflow <file> --dispatch <id>。'};
        require('./common').writeDocument(binding.packet+'.incident.json',result);
      }
    }
  }
  else if (command === 'execute-local') result = await flow.executeWorkflow(options.workflow,options.dispatch);
  else if (command === 'reconcile-dispatch') result=flow.reconcileDispatch(options.workflow,options.dispatch,true);
  else if (command === 'closeout') result = await flow.closeoutWorkflow(options.workflow);
  else throw Error('Use init|plan-checks|next|record|preflight|execute|closeout --workflow <file>');
  console.log(JSON.stringify(result, null, 2));
  if (['BUSINESS_COVERAGE_GAPS', 'BLOCKED', 'NEEDS_REVIEW', 'NEEDS_RULE_REVIEW', 'PREFLIGHT_FAILED', 'RECONCILIATION_REQUIRED', 'BUSY_OR_INTERRUPTED','CLOSEOUT_REQUIRED','DELIVERY_PENDING'].includes(result.status)) process.exitCode = 1;
  if (['execute','execute-local'].includes(command) && ['FAIL', 'ERROR', 'BLOCKED'].includes(result.execution_outcome)) process.exitCode = 1;
})().catch(error => { console.log(JSON.stringify({ status: 'BLOCKED', code: error.message.match(/^[A-Z][A-Z0-9_]+/)?.[0] || 'WORKFLOW_COMMAND_FAILED',
  ...(error.message.startsWith('BUSINESS_COVERAGE_GAPS: ') ? { issues: error.message.slice('BUSINESS_COVERAGE_GAPS: '.length).split(',') } : {}),
  instruction: '核对输入、当前阶段和证据；保留现场，不自动重复业务写入。' })); process.exitCode = 1; });
