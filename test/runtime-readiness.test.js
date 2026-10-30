'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {hashDefinition}=require('../tools/common');
const {verifyRuntimeReadiness,contractIssues}=require('../tools/runtime-readiness');
function fixture(){
 const connection={host:'fixture-read',port:3306,database:'fixture'},sha='a'.repeat(64);
 const contract={execution_target:'worker-A',readers:[{id:'projects',route:'PROJECT_READ'},{id:'spend',route:'SPEND_READ'}],queries:[{id:'hit',reader:'spend',sql:'SELECT id, total FROM spend WHERE cdate = ?',params:['2030-01-02'],key_columns:['id'],expected_rows:[{id:'7999179307985549201',total:'5.00'},{id:'7999179307985549202',total:'7.50'}]}]};
 const proof={source_evidence:[{file:'synthetic',sha256:sha}],runtime_readiness:{execution_target:'worker-A',executor_evidence:[sha],readers:contract.readers.map(r=>({...r,execution_target:'worker-A',basis:'effective-runtime',connection,source_evidence:[sha]})),queries:[{id:'hit',reader:'spend',query_revision:hashDefinition(contract.queries[0]),connection_revision:hashDefinition(connection),rows:structuredClone(contract.queries[0].expected_rows),source_evidence:[sha]}]}};
 const candidates={id:'candidates',reader:'projects',sql:'SELECT id FROM projects WHERE owner = ?',params:['fixture-owner'],key_columns:['id'],expected_rows:[{id:'7999179307985549201'},{id:'7999179307985549202'}]};
 contract.queries.push(candidates);proof.runtime_readiness.queries.push({id:'candidates',reader:'projects',query_revision:hashDefinition(candidates),connection_revision:hashDefinition(connection),rows:structuredClone(candidates.expected_rows),source_evidence:[sha]});
 return{contract,proof};
}
test('runtime gate accepts exact independently declared rows and ignores row order',()=>{
 const{contract,proof}=fixture();proof.runtime_readiness.queries[0].rows.reverse();assert.equal(verifyRuntimeReadiness(contract,proof).status,'ready');
});
test('runtime gate rejects report-only proof, guessed configuration, wrong executor, missing routes and unbound evidence',()=>{
 for(const change of [p=>delete p.runtime_readiness,p=>p.runtime_readiness.execution_target='web-A',p=>p.runtime_readiness.readers[0].basis='local-config',p=>p.runtime_readiness.readers.pop(),p=>p.runtime_readiness.readers[0].source_evidence=['invented'],p=>p.runtime_readiness.executor_evidence=[]]){
  const{contract,proof}=fixture();change(proof);assert.throws(()=>verifyRuntimeReadiness(contract,proof),/RUNTIME_READ_NOT_READY/);
 }
});
test('runtime gate rejects stale SQL, connection mismatch, missing hits, extra rows, duplicate rows, wrong totals and unsafe ID types',()=>{
 for(const change of [p=>p.runtime_readiness.queries[0].query_revision='stale',p=>p.runtime_readiness.queries[0].connection_revision='other',p=>p.runtime_readiness.queries[0].rows.pop(),p=>p.runtime_readiness.queries[0].rows.push({id:'outside',total:'6.00'}),p=>p.runtime_readiness.queries[0].rows.push(p.runtime_readiness.queries[0].rows[0]),p=>p.runtime_readiness.queries[0].rows[0].total='10.01',p=>p.runtime_readiness.queries[0].rows[0].id=Number(p.runtime_readiness.queries[0].rows[0].id)]){
  const{contract,proof}=fixture();change(proof);assert.throws(()=>verifyRuntimeReadiness(contract,proof),/RUNTIME_READ_NOT_READY/);
 }
});
test('runtime contract rejects mutating SQL and ambiguous expected identities',()=>{
 const{contract}=fixture();contract.queries[0].sql='DELETE FROM spend';assert.match(contractIssues(contract).join(),/QUERY_INVALID/);
 contract.queries[0].sql='SELECT id FROM spend';contract.queries[0].expected_rows.push(contract.queries[0].expected_rows[0]);assert.match(contractIssues(contract).join(),/QUERY_INVALID/);
});
test('every declared reader needs a query; malformed contracts produce a gate error',()=>{
 const{contract}=fixture();contract.queries.pop();assert.match(contractIssues(contract).join(),/QUERY_REQUIRED:projects/);
 contract.queries=[null];assert.deepEqual(contractIssues(contract),['RUNTIME_READ_CONTRACT_REQUIRED']);
});
