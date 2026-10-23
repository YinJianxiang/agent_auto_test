'use strict';
const fs=require('node:fs');
const code=require('./code-assistance'),{readDocument}=require('./common');
require('./integrations/tapd').loadEnvFile();
const args=process.argv.slice(2),command=args.shift(),options={};
try {
  for(let i=0;i<args.length;i++){
    if(!args[i].startsWith('--') || !args[i+1] || args[i+1].startsWith('--')) throw Error('CODE_OPTION_VALUE_REQUIRED');
    options[args[i].slice(2)]=args[++i];
  }
  let result;
  if(command==='status') result=code.status(options.config);
  else if(command==='collect') {
    if(!options.workflow||!options.query||!options.output) throw Error('CODE_WORKFLOW_QUERY_OUTPUT_REQUIRED');
    const report=code.collect({workflow:options.workflow,query:readDocument(code.localFile(options.query)),output:options.output});
    result={status:'CODE_REVIEW_REQUIRED',file:code.localFile(options.output),repositories:report.repositories.map(r=>({id:r.id,status:r.status,head:r.head||null,matches:r.evidence.length,truncated:r.truncated||false})),review_kinds:code.REVIEW_KINDS};
  } else if(command==='check') {
    if(!options.file||!fs.existsSync(code.localFile(options.file))) throw Error('LOCAL_CODE_EVIDENCE_REQUIRED');
    code.validateReport(readDocument(code.localFile(options.file)));result={status:'CODE_REVIEWED',file:code.localFile(options.file),business_verified:false};
  } else result={commands:['status [--config <local-config>]','collect --workflow <workflow> --query <local-query.json> --output <local-report.json>','check --file <local-report.json>'],config:'.test-workbench/local/code-repositories.json',runbook:'docs/runtime/code-assisted-testing.md'};
  console.log(JSON.stringify(result,null,2));
} catch(error){console.error(JSON.stringify({status:'BLOCKED',code:error.message.match(/^[A-Z][A-Z0-9_]+/)?.[0]||'LOCAL_CODE_OPERATION_FAILED'}));process.exitCode=1;}
