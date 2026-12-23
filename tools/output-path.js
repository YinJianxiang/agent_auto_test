'use strict';
const store=require('./output-store');
// Read-only lookup for scripts outside Node. Never implicitly create a requirement.
function lookup(key,area,...parts){
  const item=Object.values(store.registry().requirements).find(x=>x.key===key||x.aliases?.includes(key));
  if(!item)throw Error('OUTPUT_REQUIREMENT_NOT_REGISTERED');
  if(parts.some(x=>!x||x==='.'||x==='..'||/[\\/:]/.test(x)))throw Error('OUTPUT_INVALID_SEGMENT');
  return store.area(item,area,...parts);
}
if(require.main===module)console.log(lookup(...process.argv.slice(2)));
module.exports={lookup};
