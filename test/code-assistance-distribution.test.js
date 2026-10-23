'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),{execFileSync}=require('node:child_process'),{randomUUID}=require('node:crypto');
const {ROOT}=require('../tools/common');
test('release includes code tools and empty configuration examples, excluding local roots and code evidence',t=>{
  const taskDir=path.join(ROOT,'.test-workbench/code-release-tests',randomUUID());fs.mkdirSync(taskDir,{recursive:true});
  const marker='LOCAL_CODE_EVIDENCE_'+randomUUID();
  fs.writeFileSync(path.join(taskDir,'code-repositories.json'),JSON.stringify({version:1,repositories:[{id:'private',root:marker}]}));
  fs.writeFileSync(path.join(taskDir,'code-evidence.json'),JSON.stringify({content_kind:'code-evidence',private_marker:marker}));
  let release;
  t.after(()=>{
    for(const [base,target] of [[path.join(ROOT,'.test-workbench/code-release-tests'),taskDir],[path.join(ROOT,'.artifacts/releases'),release]]){
      if(!target)continue;const rel=path.relative(base,target);if(!rel||rel.startsWith('..')||path.isAbsolute(rel))throw Error('UNSAFE_TEST_CLEANUP');
      fs.rmSync(target,{recursive:true,force:true});
    }
  });
  release=JSON.parse(execFileSync(process.execPath,[path.join(ROOT,'scripts/distribution/build.cjs')],{cwd:ROOT,encoding:'utf8',windowsHide:true,timeout:30000})).directory;
  const manifest=JSON.parse(fs.readFileSync(path.join(release,'release-manifest.json'),'utf8'));
  for(const name of ['tools/code-assistance.js','tools/code-assist-cli.js','docs/runtime/code-assisted-testing.md','docs/examples/code-repositories.example.json']) assert.ok(manifest.files.some(x=>x.file===name),name);
  assert.ok(manifest.files.every(x=>!x.file.startsWith('.test-workbench/')&&x.file!=='.env'));
  assert.ok(JSON.parse(fs.readFileSync(path.join(release,'docs/examples/code-repositories.example.json'),'utf8')).repositories.every(r=>r.root===''));
  for(const entry of manifest.files) assert.equal(fs.readFileSync(path.join(release,entry.file)).includes(Buffer.from(marker)),false,entry.file);
  assert.equal(fs.existsSync(path.join(release,'.test-workbench/local/code-repositories.json')),false);
});
