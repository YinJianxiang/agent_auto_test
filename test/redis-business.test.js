'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { route, businessKey, encodeBusiness, decodeBusiness } = require('../tools/data/redis-business');

const nodes = ['a', 'b', 'c'].map((name, i) => ({host: `${name}.invalid`, port: 7001 + i}));
// Constants from Java Key.toString() and HashAlgorithm.KETAMA_HASH + TreeMap.ceilingEntry.
const vectors = [
  [[], 'ABC0000000000', 2],
  [[''], 'ABCAsgTpgAmY7', 2],
  [['alpha', '42'], 'ABC2c/XX+2wA6', 3],
  [['中文', 'x'], 'ABCNnh9SgfD2C', 1],
  [['demo'], 'ABC6yPr67XyYK', 2],
  [['a', 'b', 'c'], 'ABCCM4U6gurhx', 1],
];
test('Java Key vectors distinguish zero arguments, empty part, standard Base64 and UTF-8', () => {
  for (const [parts, key] of vectors) assert.equal(businessKey('ABC', parts), key);
  assert.equal(businessKey('XYZ',['a_b','c']), 'XYZCM4U6gurhx');
});
test('Ketama2 vectors use complete physical keys and 1-based node labels', () => {
  for (const [,key,index] of vectors) {
    assert.equal(route(key,nodes),index);
    assert.equal(route(key,[...nodes].reverse()),4-index);
  }
  assert.equal(route('中文',nodes),1);
  assert.equal(route('raw:{test}',nodes),3);
  assert.equal(route('raw:{test}',nodes.slice(0,1)),1);
});
test('exact ring hits include the current point; past the last point wraps to the first', () => {
  for (const [key,index] of [['a.invalid:7001-0',1],['b.invalid:7002-10',2],['c.invalid:7003-39',3],['wrap13350',2]]) {
    assert.equal(route(key,nodes),index);
  }
});
test('unsupported key variants and ambiguous endpoints fail closed', () => {
  for (const parts of [[1], [null], {}, Array(1), ['\ud800']]) assert.throws(()=>businessKey('ABC',parts),/REDIS_BUSINESS/);
  assert.throws(()=>businessKey('AB',[]),/INVALID_KEY/);
  for (const invalid of [[], [nodes[0],nodes[0]], [{host:'::1',port:7001}], [{...nodes[0],hostMap:'alias'}], [{host:'a.invalid',port:0}]]) {
    assert.throws(()=>route('key',invalid),/REDIS_BUSINESS/);
  }
});
test('Jackson byte vectors: default map omission, surrogate pair, control escapes and quoted strings', () => {
  const text = '{"ok":true,"label":"中文\\uD83D\\uDE03\\u001B"}';
  const data = {ok:true,label:'中文😃\u001b'};
  assert.equal(encodeBusiness({skip:null,...data}),text);
  assert.deepEqual(decodeBusiness(text),data);
  for (const [value, expected] of [[null,''],['text','"text"'],['','""'],[42,'42'],[true,'true'],[1.25,'1.25'],
    ['\\u00ab','"\\\\u00ab"'],[[1,null,{name:'x'}],'[1,null,{"name":"x"}]']]) {
    assert.equal(encodeBusiness(value),expected);
    assert.deepEqual(decodeBusiness(expected),value);
  }
});
test('unsupported serializers, lossy numbers, malformed or cyclic data are not silently converted', () => {
  const cycle = {}; cycle.loop = cycle;
  for (const value of [new Date(), Buffer.from('x'), NaN, Infinity, {x:undefined}, -0, 1e-6, 2n, cycle, Array(2)]) {
    assert.throws(()=>encodeBusiness(value),/REDIS_BUSINESS/);
  }
  for (const invalid of [Buffer.alloc(0),'not-json','9007199254740993','"\\ud800"','1e400']) {
    assert.throws(()=>decodeBusiness(invalid),/REDIS_BUSINESS/);
  }
});
