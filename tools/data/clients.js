'use strict';
// Driver boundary shared by health, structured operations and compatibility adapters.
// Callers resolve the project profile before reaching this module. No env fallback here.
function mysqlOptions(node, timeout = node.connectTimeout || 10000) {
  return { ...node, connectTimeout: timeout, multipleStatements:false, namedPlaceholders:false,
    flags:['-LOCAL_FILES','FOUND_ROWS'] };
}
function mysqlClient(options) {
  return require('mysql2').createConnection(mysqlOptions(options)).promise();
}
function closeMysql(client) {
  const socket=client?.connection?.stream;
  try { client?.destroy(); } finally { socket?.destroy(); }
}
async function openMysql(options) {
  if(!options || typeof options!=='object') throw Error('DATABASE_CONFIG_REQUIRED');
  const client=mysqlClient(options);
  let timer;
  try {
    await Promise.race([client.connect(),new Promise((_,reject)=>{
      timer=setTimeout(()=>reject(Error('CONNECT_TIMEOUT')),options.connectTimeout || 10000);
    })]);
    return client;
  } catch (e) { closeMysql(client); throw e; }
  finally { clearTimeout(timer); }
}
function redisOptions(node, timeout) {
  return {...node,db:0,lazyConnect:true,connectTimeout:timeout,enableReadyCheck:false,
    disableClientInfo:true,enableOfflineQueue:false,retryStrategy:()=>null,maxRetriesPerRequest:0,
    autoResendUnfulfilledCommands:false,autoResubscribe:false};
}
function redisClient(options) {
  const Redis=require('ioredis');
  return new Redis(options);
}
module.exports={mysqlOptions,mysqlClient,openMysql,closeMysql,redisOptions,redisClient};
