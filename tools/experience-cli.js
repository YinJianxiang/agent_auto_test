'use strict';
const api=require('./experience'),{readDocument}=require('./common'),path=require('node:path');
const argv=process.argv.slice(2),command=argv.shift(),o={};
for(let i=0;i<argv.length;i++)if(argv[i].startsWith('--'))o[argv[i].slice(2)]=argv[++i];
try {
 let result;
 if(command==='capture')result=api.capture(path.resolve(o.input),path.resolve(o.output));
 else if(command==='publish')result=api.publish(path.resolve(o.input),o.store&&path.resolve(o.store));
 else if(command==='retrieve')result=api.retrieve({query:o.query,scope:readDocument(path.resolve(o.scope)),store:o.store&&path.resolve(o.store),output:path.resolve(o.output),evidence:o.evidence&&path.resolve(o.evidence)});
 else if(command==='check') { api.validateReview(readDocument(path.resolve(o.input))); result={status:'REVIEW_VALID'}; }
 else result={commands:['capture --input <user-message.json> --output <candidate.json>','publish --input <reviewed-experience.json> [--store <directory>]','retrieve --query <goal> --scope <scope.json> --output <packet.json> [--store <directory>]','check --input <reviewed-packet.json>'],note:'Agent extracts/classifies guidance; the CLI captures literal source and validates review. It does not read client chat automatically.'};
 console.log(JSON.stringify(result,null,2));
} catch(e) { console.error(JSON.stringify({status:'BLOCKED',code:e.message.match(/^[A-Z][A-Z0-9_]+/)?.[0]||'EXPERIENCE_COMMAND_FAILED'}));process.exitCode=1; }
