'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const agent=require('../tools/execution-agent');
test('dispatch hash covers the knowledge snapshot and reviewed conclusions before claim',t=>{
  const {ROOT,writeDocument,readDocument}=require('../tools/common');
  const dispatch=require('../tools/execution-dispatch');
  const dir=fs.mkdtempSync(path.join(ROOT,'dispatch-test-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const file=path.join(dir,'workflow.json'),run=path.join(dir,'run.json');
  const state={workflow_id:'W',artifacts:{run:{file:run},task:{file:path.join(dir,'task.json')},bound:{file:path.join(dir,'bound.json')}}};
  writeDocument(file,state);writeDocument(run,{run_id:'R'});
  const knowledge_context={stage:'execute',version:'v1',skills:[{name:'A'},{name:'B'}],items:[{summary:'Fixture',path:'local.md',version:1}]};
  const reviewed_conclusions={rules:[{id:'H',expected:'Heading'}]};
  const binding=dispatch.reserve(file,state,'fixture',[],{knowledge_context,reviewed_conclusions});
  const packet=readDocument(binding.packet);
  assert.deepEqual(packet.knowledge_context,knowledge_context);
  assert.deepEqual(packet.reviewed_conclusions,reviewed_conclusions);
  packet.knowledge_context.version='modified';writeDocument(binding.packet,packet);
  assert.throws(()=>dispatch.claim(file,binding.dispatch_id),/DISPATCH_MISMATCH/);
  assert.ok(!fs.existsSync(binding.packet+'.claim'));
});
test('timeout stops an unresponsive CLI without retrying',async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'execution-agent-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true,maxRetries:5}));
  const workbench=path.join(dir,'config.json');
  fs.writeFileSync(workbench,JSON.stringify({agent_roles:{execution:'slow',timeout_ms:150,
    providers:{slow:{command:process.execPath,args:['-e','setInterval(()=>{},1000)','{prompt}']}}}}));
  await assert.rejects(agent.delegate(path.join(dir,'workflow.json'),{workbench}),/EXECUTION_AGENT_TIMEOUT/);
  assert.equal(fs.readdirSync(path.join(dir,'execution-agents')).length,1);
});
test('routing defaults are local and unknown providers fail closed',t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'execution-agent-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const file=path.join(dir,'config.json');
  assert.deepEqual(agent.config(file),{generation:'current-agent',execution:'local'});
  fs.writeFileSync(file,JSON.stringify({agent_roles:{generation:'current-agent',execution:'codebuddy'}}));
  assert.equal(agent.config(file).execution,'codebuddy');
  fs.writeFileSync(file,JSON.stringify({agent_roles:{execution:'unknown'}}));
  assert.throws(()=>agent.config(file),/UNSUPPORTED_EXECUTION/);
});
test('only final CLI result is returned and authentication text cannot imply success',()=>{
  const result=agent.compact([{type:'message',content:'large transcript'},{type:'result',result:'done',usage:{input_tokens:4},is_error:false}]);
  assert.equal(result.result,'done');assert.equal(result.content,undefined);
  assert.throws(()=>agent.compact([{type:'message',content:'Authentication required'}]),/RESULT_REQUIRED/);
});
test('execution providers receive a packet reference without embedding knowledge into the command',()=>{
  const packet=path.join('local tasks','task.json');
  const prompt=agent.prompt('workflow.json','node',{packet,dispatch_id:'D1'});
  assert.ok(prompt.includes(JSON.stringify(packet)));
  assert.match(prompt,/knowledge_context and reviewed_conclusions for reference only/);
  assert.match(prompt,/execute-local --workflow 'workflow.json' --dispatch 'D1'/);
});
test('delegation persists compact receipt, not a claimed business verdict',async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'execution-agent-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const workbench=path.join(dir,'config.json');fs.writeFileSync(workbench,JSON.stringify({agent_roles:{execution:'codebuddy'}}));
  const result=await agent.delegate(path.join(dir,'workflow.json'),{workbench,runProcess:async(prompt,out)=>{
    assert.match(prompt,/execute-local/);assert.match(prompt,/Do not generate/);
    fs.writeFileSync(out,JSON.stringify([{type:'result',result:'executed',is_error:false}]));return 0;
  }});
  assert.equal(result.provider,'codebuddy');assert.ok(fs.existsSync(result.receipt));assert.equal(result.outcome,undefined);
});
test('custom execution provider is independent and receives prompt as one argument',async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'execution-agent-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const workbench=path.join(dir,'config.json');
  fs.writeFileSync(workbench,JSON.stringify({agent_roles:{execution:'other',providers:{other:{command:process.execPath,args:['-e','process.stdout.write(process.argv[1].includes("execute-local")?"received":"bad")','{prompt}'],result_format:'text'}}}}));
  const result=await agent.delegate(path.join(dir,'workflow.json'),{workbench});
  assert.equal(result.provider,'other');assert.equal(JSON.parse(fs.readFileSync(result.receipt,'utf8')).result,'received');
});
