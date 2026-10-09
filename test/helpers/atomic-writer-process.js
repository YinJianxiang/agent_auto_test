'use strict';
const { atomicWrite } = require('../../tools/atomic-write');
const [file, writer] = process.argv.slice(2);
for (let sequence = 0; sequence < 20; sequence++) {
  atomicWrite(file, JSON.stringify({ writer, sequence, payload:writer.repeat(32768) }));
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,10);
}
