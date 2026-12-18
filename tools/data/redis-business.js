'use strict';
const { createHash } = require('node:crypto');

function requireValid(ok, code) {
  if (!ok) throw new Error('REDIS_BUSINESS_' + code);
}
function validText(value) {
  return typeof value === 'string' && value.isWellFormed();
}
function md5(text) {
  return createHash('md5').update(text, 'utf8').digest();
}

// Default Key(String, String...). The prefix is outside the digest.
function businessKey(prefix, parts) {
  requireValid(validText(prefix) && prefix.length === 3 && Array.isArray(parts), 'INVALID_KEY');
  for (const part of parts) requireValid(validText(part), 'INVALID_PART');
  return prefix + (parts.length ? md5(parts.join('_')).toString('base64').slice(7, 17) : '0000000000');
}

// Each node represents one independent Ketama cluster, not a replica.
function route(key, nodes) {
  requireValid(validText(key) && key.length, 'INVALID_KEY');
  requireValid(Array.isArray(nodes) && nodes.length > 0 && nodes.length <= 32, 'INVALID_NODES');
  const labels = new Set();
  const target = md5(key).readUInt32LE(0);
  let first = Infinity, firstNode, next = Infinity, nextNode;
  for (const [index, node] of nodes.entries()) {
    const { host, port } = node || {};
    requireValid(validText(host) && /^[A-Za-z0-9._-]+$/.test(host) && Number.isInteger(port)
      && port > 0 && port <= 65535 && node.hostMap == null && node.servers == null, 'UNSUPPORTED_NODE');
    const label = `${host}:${port}`;
    requireValid(!labels.has(label), 'DUPLICATE_NODE');
    labels.add(label);
    // Stream the minimum and ceiling. Equal positions overwrite like TreeMap.put.
    for (let i = 0; i < 40; i++) {
      const hash = md5(`${label}-${i}`);
      for (let offset = 0; offset < 16; offset += 4) {
        const point = hash.readUInt32LE(offset);
        if (point <= first) { first = point; firstNode = index + 1; }
        if (point >= target && point <= next) { next = point; nextNode = index + 1; }
      }
    }
  }
  return nextNode ?? firstNode;
}

function validate(value, depth = 0) {
  requireValid(depth <= 64, 'VALUE_DEPTH');
  if (value === null || typeof value === 'boolean' || validText(value)) return;
  if (typeof value === 'number') {
    requireValid(Number.isFinite(value) && Math.abs(value) <= Number.MAX_SAFE_INTEGER && !Object.is(value, -0), 'UNSUPPORTED_NUMBER');
    return;
  }
  requireValid(typeof value === 'object', 'UNSUPPORTED_VALUE');
  const array = Array.isArray(value);
  const proto = Object.getPrototypeOf(value);
  requireValid(array ? proto === Array.prototype : proto === Object.prototype || proto === null, 'UNSUPPORTED_VALUE');
  const keys = Reflect.ownKeys(value);
  if (array) requireValid(keys.length === value.length + 1, 'UNSUPPORTED_ARRAY');
  for (const key of keys) {
    if (array && key === 'length') continue;
    if (array) requireValid(typeof key === 'string' && /^(0|[1-9]\d*)$/.test(key) && +key < value.length, 'UNSUPPORTED_ARRAY');
    const property = Object.getOwnPropertyDescriptor(value, key);
    requireValid(validText(key) && property.enumerable && Object.hasOwn(property, 'value'), 'UNSUPPORTED_FIELD');
    validate(property.value, depth + 1);
  }
}
function encodeBusiness(value) {
  validate(value);
  if (value === null) return ''; // JsonUtil.obj2Byte(null) is a zero-length byte array.
  const json = JSON.stringify(value, function (key, item) {
    if (item === null && !Array.isArray(this)) return undefined;
    if (typeof item === 'number' && !Number.isInteger(item)) {
      requireValid(Math.abs(item) >= 0.001 && Math.abs(item) < 1e7, 'UNSUPPORTED_NUMBER');
    }
    return item;
  });
  // Jackson's UTF8JsonGenerator uses uppercase hex and escapes both surrogate units.
  return json.replace(/\\\\|\\u[0-9a-f]{4}|[\ud800-\udfff]/g, part => {
    if (part.length === 2) return part;
    return '\\u' + (part.length === 1 ? part.charCodeAt(0).toString(16) : part.slice(2)).toUpperCase();
  });
}
function decodeBusiness(text) {
  requireValid(validText(text), 'INVALID_TEXT');
  if (text === '') return null;
  let value;
  try { value = JSON.parse(text); }
  catch { throw new Error('REDIS_BUSINESS_INVALID_JSON'); }
  validate(value);
  return value;
}
module.exports = { route, businessKey, encodeBusiness, decodeBusiness };
