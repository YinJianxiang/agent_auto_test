'use strict';
// Only regular files are opened. Junctions are opaque inventory entries, never traversal roots.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const digest=bytes=>crypto.createHash('sha256').update(bytes).digest('hex');
function hash(file){
  const fd=fs.openSync(file,'r'),buf=Buffer.allocUnsafe(1024*256),h=crypto.createHash('sha256');
  try {let n;while((n=fs.readSync(fd,buf))>0)h.update(buf.subarray(0,n));return h.digest('hex');}
  finally {fs.closeSync(fd);}
}
function join(root,name){
  const target=path.resolve(root,name),rel=path.relative(root,target);
  if(!rel||rel==='..'||rel.startsWith('..'+path.sep)||path.isAbsolute(rel)||name.includes(':'))throw Error('INVALID_SNAPSHOT_PATH: '+name);
  return target;
}
function scan(root,withDigest=true){
  const files=[],dirs=[],links=[];
  function walk(dir,base){
    for(const name of fs.readdirSync(dir).sort()){
      const file=path.join(dir,name),ref=base+name,stat=fs.lstatSync(file);
      if(stat.isSymbolicLink()){links.push({path:ref,target:fs.readlinkSync(file)});continue;}
      if(stat.isDirectory()){dirs.push(ref);walk(file,ref+'/');continue;}
      if(!stat.isFile())throw Error('SPECIAL_FILE: '+ref);
      files.push({path:ref,size:stat.size,mtime:stat.mtimeMs,...withDigest?{sha256:hash(file)}:{}});
    }
  }
  if(fs.existsSync(root)){
    if(fs.lstatSync(root).isSymbolicLink())throw Error('SNAPSHOT_ROOT_LINK');
    walk(root,'');
  }
  return {dirs,links,files};
}
function compare(snapshot,actual,includeTime=false){
  const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
  if(!same(snapshot.links,actual.links)||!same(snapshot.dirs,actual.dirs)||snapshot.files.length!==actual.files.length)throw Error('SNAPSHOT_TREE_CHANGED');
  for(const [i,f]of snapshot.files.entries()){
    const next=actual.files[i];
    if(f.path!==next.path||f.size!==next.size||(includeTime&&f.mtime!==next.mtime)||(next.sha256&&next.sha256!==f.sha256))throw Error('SNAPSHOT_CHANGED: '+f.path);
  }
}
module.exports={scan,hash,digest,compare,join};
