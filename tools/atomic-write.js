'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');

const RETRY_DELAYS = [50, 100, 200, 400];
const TRANSIENT_CODES = new Set(['EPERM', 'EACCES', 'EBUSY']);
const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

// Dependency seam lets tests inject filesystem faults without changing global fs.
function createAtomicWriter(io = fs, wait = sleep) {
  return function atomicWrite(file, body) {
    io.mkdirSync(path.dirname(file), { recursive:true });
    const temp = `${file}.${process.pid}.${randomUUID()}.tmp`;
    let fd, ownsTemp = false, attempts = 0;
    try {
      fd = io.openSync(temp, 'wx');
      ownsTemp = true;
      io.writeFileSync(fd, body, { encoding:'utf8' });
      io.fsyncSync(fd);
      io.closeSync(fd);
      fd = undefined;
      for (;;) {
        attempts++;
        try { io.renameSync(temp, file); break; }
        catch (error) {
          if (!TRANSIENT_CODES.has(error.code) || attempts > RETRY_DELAYS.length) throw error;
          wait(RETRY_DELAYS[attempts - 1]);
        }
      }
      ownsTemp = false;
    } catch (error) {
      // Never remove/truncate the destination to work around Windows sharing locks.
      if (fd !== undefined) {
        try { io.closeSync(fd); } catch (closeError) { error.close_error_code = closeError.code; }
      }
      if (ownsTemp) {
        try { io.unlinkSync(temp); }
        catch (cleanupError) { error.temp_cleanup = { file:temp, code:cleanupError.code }; }
      }
      error.atomic_write = { target:file, rename_attempts:attempts };
      throw error;
    }
  };
}

module.exports = { atomicWrite:createAtomicWriter(), createAtomicWriter };
