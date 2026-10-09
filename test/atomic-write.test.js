'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { atomicWrite, createAtomicWriter } = require('../tools/atomic-write');

function setup(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'atomic-state-'));
  t.after(() => fs.rmSync(dir,{ recursive:true, force:true }));
  const file = path.join(dir,'state.json');
  fs.writeFileSync(file,'{"old":true}');
  return { dir, file };
}
const failure = (code) => Object.assign(new Error('injected filesystem failure'),{ code });

test('temporary sharing violations retry the same replacement while preserving old state', (t) => {
  const { dir, file } = setup(t); const waits = []; let attempts = 0; const temps = new Set();
  const write = createAtomicWriter({ ...fs, renameSync:(temp,target) => {
    temps.add(temp); attempts++;
    assert.equal(fs.readFileSync(file,'utf8'),'{"old":true}');
    if (attempts < 3) throw failure(attempts === 1 ? 'EPERM' : 'EBUSY');
    fs.renameSync(temp,target);
  } },(ms)=>waits.push(ms));
  write(file,'{"new":true}');
  assert.deepEqual(waits,[50,100]);
  assert.equal(temps.size,1);
  assert.deepEqual(JSON.parse(fs.readFileSync(file,'utf8')),{ new:true });
  assert.deepEqual(fs.readdirSync(dir),['state.json']);
});

test('persistent access failure is bounded and does not replace or remove old state', (t) => {
  const { dir, file } = setup(t); const waits = [];
  const write = createAtomicWriter({ ...fs, renameSync:()=>{throw failure('EACCES');} },(ms)=>waits.push(ms));
  assert.throws(()=>write(file,'sensitive new body'),(e)=>e.code === 'EACCES' && e.atomic_write.rename_attempts === 5);
  assert.deepEqual(waits,[50,100,200,400]);
  assert.equal(fs.readFileSync(file,'utf8'),'{"old":true}');
  assert.deepEqual(fs.readdirSync(dir),['state.json']);
});

test('non-transient rename errors fail immediately', (t) => {
  const { file } = setup(t);
  const write = createAtomicWriter({ ...fs, renameSync:()=>{throw failure('ENOENT');} },()=>assert.fail('must not retry'));
  assert.throws(()=>write(file,'new'),(e)=>e.code === 'ENOENT' && e.atomic_write.rename_attempts === 1);
  assert.equal(fs.readFileSync(file,'utf8'),'{"old":true}');
});

test('partial write or flush failure cleans its temp and preserves destination', (t) => {
  const { dir, file } = setup(t);
  for (const stage of ['write','flush']) {
    const io = { ...fs };
    if (stage === 'write') io.writeFileSync=(fd)=>{ fs.writeSync(fd,'partial'); throw failure('ENOSPC'); };
    else io.fsyncSync=()=>{throw failure('EIO');};
    assert.throws(()=>createAtomicWriter(io)(file,'new'));
    assert.equal(fs.readFileSync(file,'utf8'),'{"old":true}');
    assert.deepEqual(fs.readdirSync(dir),['state.json']);
  }
});

test('temp cleanup failure is reported alongside the original error', (t) => {
  const { file } = setup(t);
  const write = createAtomicWriter({ ...fs, renameSync:()=>{throw failure('ENOENT');}, unlinkSync:()=>{throw failure('EPERM');} });
  assert.throws(()=>write(file,'new'),(e)=>e.code === 'ENOENT' && e.temp_cleanup.code === 'EPERM');
  assert.equal(fs.readFileSync(file,'utf8'),'{"old":true}');
});

test('concurrent processes only expose complete JSON documents to readers', async (t) => {
  const { dir, file } = setup(t);
  atomicWrite(file,JSON.stringify({ writer:'A',sequence:-1,payload:'A'.repeat(32768) }));
  let finished = 0;
  const runs = ['A','B'].map((writer)=>new Promise((resolve,reject)=>{
    const child=spawn(process.execPath,[path.join(__dirname,'helpers/atomic-writer-process.js'),file,writer],{ windowsHide:true,stdio:'ignore' });
    child.once('error',reject);
    child.once('exit',(code)=>{finished++;code===0?resolve():reject(new Error(`writer failed: ${code}`));});
  }));
  let reads=0;
  while (finished < 2) {
    const doc=JSON.parse(fs.readFileSync(file,'utf8'));
    assert.equal(doc.payload,doc.writer.repeat(32768)); reads++;
    await new Promise((resolve)=>setTimeout(resolve,5));
  }
  await Promise.all(runs);
  assert.ok(reads>1);
  assert.deepEqual(fs.readdirSync(dir),['state.json']);
});

test('Windows real sharing lock released during retries permits replacement', { skip:process.platform !== 'win32' }, async (t) => {
  const { file } = setup(t);
  // FileShare.Read permits readers but denies replacement until the handle closes.
  const command = `$f=[IO.File]::Open('${file.replaceAll("'","''")}',[IO.FileMode]::Open,[IO.FileAccess]::Read,[IO.FileShare]::Read); [Console]::WriteLine('locked'); [Console]::Out.Flush(); Start-Sleep -Milliseconds 250; $f.Dispose()`;
  const child=spawn('powershell.exe',['-NoProfile','-NonInteractive','-Command',command],{ windowsHide:true,stdio:['ignore','pipe','pipe'] });
  const exited=new Promise((resolve,reject)=>{child.once('error',reject);child.once('exit',(code)=>code===0?resolve():reject(new Error(`lock helper failed: ${code}`)));});
  await new Promise((resolve,reject)=>{child.stdout.once('data',resolve);child.once('error',reject);child.once('exit',(code)=>{if(code!==0)reject(new Error('lock helper failed'));});});
  let attempts=0;
  const realWriter=createAtomicWriter({ ...fs, renameSync:(...args)=>{attempts++;return fs.renameSync(...args);} });
  realWriter(file,'{"recovered":true}');
  await exited;
  assert.ok(attempts>1,'must actually encounter the Windows sharing lock');
  assert.equal(JSON.parse(fs.readFileSync(file,'utf8')).recovered,true);
});
