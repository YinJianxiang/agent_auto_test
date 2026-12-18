'use strict';
const {run}=require('../data-cli');
// In-memory calls use the same project root, planning, audit and error contract as npm run data.
function operate(provider,action,input,{purpose='query',dryRun=false}={}) {
  return run([],undefined,undefined,undefined,{provider,action,input,purpose,dryRun});
}
module.exports={operate};
