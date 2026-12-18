'use strict';
// Offline adapter tests only: never invoke the historical script CLIs.
const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const common = require('../tools/common');
const config = require('../tools/data/config');
const session = require('../tools/data/session');
const target = {host:'example.invalid',port:3306,database:'offline'};
function setup(t, reply) {
  const files = require.resolve('./project-data');
  delete require.cache[files];
  t.after(()=>{delete require.cache[files];});
  t.mock.method(config,'load',()=>({env:{DATA_ENVIRONMENT:'market-admin-test',DB_HOST:target.host,DB_NAME:target.database,DB_USER:'offline'}}));
  t.mock.method(common,'readDocument',()=>({fixture_policy:{environment:'test',enabled:true,target,tables:{day:{name:'ad_advertiser_dash_base_metrics_v2_day',lease_column:'dept_name'}}}}));
  t.mock.method(session,'operate',reply || (()=>assert.fail('unexpected query')));
  return require('./project-data');
}
test('historical target mismatch blocks before resolving any query', async t=>{
  const api=setup(t);
  config.load.mock.mockImplementation(()=>({env:{DATA_ENVIRONMENT:'market-admin-test',DB_HOST:'other.invalid',DB_NAME:'offline',DB_USER:'offline'}}));
  await assert.rejects(api.count(api.TOP,api.DAY,'dept_name',[randomUUID()]),/TARGET_MISMATCH/);
});
test('historical ownership and table/lease checks fail closed',async t=>{
  const api=setup(t);
  await assert.rejects(api.assertTopClean({status:'cleaned',target_hash:'different',tables:[]}),/MANIFEST_MISMATCH/);
  await assert.rejects(api.count(api.TOP,api.DAY,'wrong',[randomUUID()]),/MAPPING_MISMATCH/);
  await assert.rejects(api.count(api.TOP,api.DAY,'dept_name',['']),/LEASE_REQUIRED/);
  assert.throws(()=>api.authorizeTop({environment_ref:'foreign'}),/ENVIRONMENT_REQUIRED|OVERRIDE_DENIED/);
});
test('count uses deduplicated bounded in-lists and only read requests',async t=>{
  const sizes=[];
  const api=setup(t,async (provider,action,input,opts)=>{
    assert.deepEqual([provider,action,opts.purpose],['mysql','query','verify']);
    assert.deepEqual(input.columns,[{fn:'COUNT',column:'*',as:'n'}]);
    sizes.push(input.where.dept_name.length);
    return {status:'SUCCEEDED',result:{rows:[{n:'2'}],truncated:false}};
  });
  const ids=Array.from({length:501},()=>randomUUID());
  assert.equal(await api.count(api.TOP,api.DAY,'dept_name',[...ids,ids[0]]),4);
  assert.deepEqual(sizes,[500,1]);
});
test('invalid result cannot be mistaken for zero remaining',async t=>{
  const api=setup(t,async()=>({status:'SUCCEEDED',result:{rows:[{n:null}],truncated:false}}));
  await assert.rejects(api.count(api.TOP,api.DAY,'dept_name',[randomUUID()]),/COUNT_INVALID/);
});
