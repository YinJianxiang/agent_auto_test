'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {execFileSync}=require('node:child_process');
const {ROOT,writeDocument,readDocument,sha256File,hashDefinition}=require('../tools/common');
test('card rejection exits the real CLI listener through stdin EOF without TAPD access',t=>{
  const dir=fs.mkdtempSync(path.join(ROOT,'.test-workbench/acceptance-listener-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const reference=path.join(dir,'evidence.json');writeDocument(reference,{});const ref={file:reference,sha256:sha256File(reference)};
  const c={review:ref,run:ref,document:ref,evidence:[ref],issues:[],tapd_api_base:process.env.TAPD_API_BASE_URL || 'https://api.tapd.cn'};c.revision=hashDefinition(c);
  const file=path.join(dir,'flow.json');writeDocument(file,{id:'flow',status:'awaiting-confirmation',confirmation:c,card:{profile:'corp:self',conversation:'conv',operator:'self',revision:c.revision,nonce:'nonce',surface:'surface',biz_id:'biz',created_at:Date.now()}});
  const fake=path.join(dir,'dws.cjs');
  fs.writeFileSync(fake,`if(process.argv[2]==='event') {console.error('[event] ready event_key=user_card_action_triggered bus_pid=1 subscribe_id=test');setTimeout(()=>console.log(JSON.stringify({type:'user_card_action_triggered',event_id:'event',payload:{body:{bizInfoDTO:{bizId:'biz'},operatorDTO:{openDingTalkId:'self'},conversationContextDTO:{openConversationId:'conv'},triggerTimestamp:Date.now(),a2uiEvent:{action:{name:'acceptance_decision',surfaceId:'surface',sourceComponentId:'no',context:{flow:'flow',revision:${JSON.stringify(c.revision)},nonce:'nonce',choice:'reject'}}}}}})),20);process.stdin.resume();process.stdin.on('end',()=>process.exit(0));}else console.log(JSON.stringify({success:true}));`);
  const stdout=execFileSync(process.execPath,['tools/acceptance-cli.js','listen','--file',file],{cwd:ROOT,env:{...process.env,DINGTALK_CLI_PATH:fake},encoding:'utf8',timeout:10000});
  assert.match(stdout,/listening/);assert.match(stdout,/finished-rejected/);assert.equal(readDocument(file).status,'finished-rejected');
});
