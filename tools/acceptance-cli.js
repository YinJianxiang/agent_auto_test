'use strict';
const fs=require('node:fs'),path=require('node:path'),readline=require('node:readline');
const {spawn}=require('node:child_process');
const flow=require('./acceptance-workflow');
const {ROOT,readDocument}=require('./common');
require('./integrations/tapd').loadEnvFile();
const argv=process.argv.slice(2),command=argv.shift(),options={};
for(let i=0;i<argv.length;i++)if(argv[i].startsWith('--'))options[argv[i].slice(2)]=argv[++i];
async function listen(file,beforeSend){
  const s=readDocument(file);if(s.status!=='awaiting-confirmation' && !(beforeSend && s.status==='ready-confirmation'))throw Error('ACCEPTANCE_NO_PENDING_CARD');
  const binary=require('./integrations/dws').executable(),script=/\.(cjs|js)$/.test(binary);
  const profile=s.card?.profile || process.env.DINGTALK_CLI_PROFILE;
  if(!profile)throw Error('ACCEPTANCE_CARD_TARGET_REQUIRED');
  const args=['event','consume','user_card_action_triggered','--flatten','--format','ndjson','--duration',options.duration || '10m','--profile',profile];
  const child=spawn(script?process.execPath:binary,script?[binary,...args]:args,{cwd:ROOT,env:process.env,windowsHide:true,stdio:['pipe','pipe','pipe']});
  let chain=Promise.resolve(),ready=false,stderr='';const pending=[];
  const processLine=line=>{if(!ready){if(pending.length<100)pending.push(line);return;}chain=chain.then(async()=>{let event;try{event=JSON.parse(line);}catch{return;}const result=await flow.handleEvent(file,event);if(result.status!=='ignored'){console.log(JSON.stringify({status:result.status,submissions:result.submissions}));child.stdin.end();}}).catch(error=>{console.error(error.message.match(/^[A-Z_]+/)?.[0] || 'ACCEPTANCE_EVENT_FAILED');child.stdin.end();});};
  child.stderr.setEncoding('utf8');child.stderr.on('data',value=>{stderr=(stderr+value).slice(-8192);if(!ready && /\[event\] ready /.test(stderr)){ready=true;console.log(JSON.stringify({status:'listening'}));if(beforeSend)chain=chain.then(beforeSend).catch(error=>{console.error(error.message.match(/^[A-Z_]+/)?.[0] || 'ACCEPTANCE_CARD_FAILED');child.stdin.end();});for(const line of pending.splice(0))processLine(line);}});
  const lines=readline.createInterface({input:child.stdout});lines.on('line',processLine);
  const stop=()=>child.kill('SIGTERM');process.once('SIGINT',stop);process.once('SIGTERM',stop);
  try{await new Promise((resolve,reject)=>{child.once('error',()=>reject(Error('ACCEPTANCE_LISTENER_FAILED')));child.once('close',exit=>exit===0 || exit===null?resolve():reject(Error('ACCEPTANCE_LISTENER_FAILED')));});await chain;if(!ready)throw Error('ACCEPTANCE_LISTENER_NOT_READY');}
  finally{process.removeListener('SIGINT',stop);process.removeListener('SIGTERM',stop);lines.close();}
}
(async()=>{
  if(!command || command==='help'){console.log(JSON.stringify({commands:['init --query <需求名称/编号/链接>','choose --story-id <候选ID>','bind --plan <审阅后的冒烟/全量计划>','execute','review --diagnosis <问题诊断.json>','request-confirmation','listen --duration 10m','status'],note:'除init外均需 --file <flow.json>。确认通过卡片回调，CLI没有伪造用户确认入口。'}));return;}
  const store=require('./output-store');
  let file=options.file && store.resolve(path.resolve(options.file));
  if(command==='init' && !file){
    if(!options.query)throw Error('REQUIREMENT_QUERY_REQUIRED');
    const query=options.query;
    const item=store.requirement({key:/^\d+$/.test(query)?'TAPD-'+query:undefined,
      url:/^https?:\/\//i.test(query)?query:undefined,title:options.title || query,category:options.category});
    file=path.join(store.allocate(store.area(item,'analysis','acceptance')),'flow.json');
  }
  if(!file)throw Error('ACCEPTANCE_FILE_REQUIRED');
  let result;
  if(command==='init'){if(!options.query)throw Error('REQUIREMENT_QUERY_REQUIRED');result=await flow.init(file,options.query);}
  else if(command==='choose')result=flow.choose(file,options['story-id']);
  else if(command==='bind')result=flow.bind(file,path.resolve(options.plan));
  else if(command==='execute')result=await flow.execute(file);
  else if(command==='review')result=flow.review(file,path.resolve(options.diagnosis));
  else if(command==='request-confirmation')return listen(file,async()=>{const sent=await flow.requestConfirmation(file);console.log(JSON.stringify({status:sent.status,file}));});
  else if(command==='listen')return listen(file);
  else if(command==='status')result=readDocument(file);
  else throw Error('ACCEPTANCE_COMMAND_UNKNOWN');
  console.log(JSON.stringify({file,status:result.status,story:result.story,candidates:result.status==='awaiting-requirement-choice'?result.candidates:undefined,current_stage:result.current_stage,confirmation_document:result.confirmation?.document,submissions:result.submissions},null,2));
})().catch(error=>{console.error(error.message.match(/^[A-Z_]+/)?.[0] || 'ACCEPTANCE_FAILED');process.exitCode=1;});
