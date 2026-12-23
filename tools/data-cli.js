'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { load } = require('./data/config');
const { health } = require('./data/health');

const { DataError, check, commands, writes } = require('./data/mysql-plan');
const { execute } = require('./data/mysql');
const { measure } = require('./execution-performance');

function inputFile(root, name) {
  try {
    check(typeof name === 'string' && /\.json$/i.test(name) && !path.isAbsolute(name) && !name.includes(':'));
    const requested = path.resolve(root, name);
    const file = path.resolve(root) === path.resolve(__dirname, '..') ? require('./output-store').resolve(requested) : requested;
    const inside = p => !path.relative(root, p).startsWith('..') && !path.isAbsolute(path.relative(root, p));
    check(inside(file) && inside(fs.realpathSync(file)));
    const stat = fs.lstatSync(file);
    check(stat.isFile() && stat.size <= 1048576);
    return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
  } catch { throw new DataError('INVALID_INPUT_FILE'); }
}
function request(args, root, record) {
  const [, action, flag, value, dry] = args;
  check(commands.includes(action), 'INVALID_COMMAND');
  record.operation = 'mysql.' + action;
  record.dry_run = dry === '--dry-run';
  if (action === 'tables') { check(args.length === 2); return {}; }
  if (action === 'query' || writes.includes(action)) {
    check(flag === '--input' && (args.length === 4 || (args.length === 5 && writes.includes(action) && record.dry_run)));
    return inputFile(root, value);
  }
  check(args.length === 4 && flag === '--table');
  return { table: value };
}

function finishAudit(file, record) {
  const pending = file + '.pending';
  fs.writeFileSync(pending, JSON.stringify(record, null, 2) + '\n', { flag: 'wx', mode: 0o600, flush: true });
  fs.renameSync(pending, file);
}
async function run(args, root = path.resolve(__dirname, '..'), connect, finalize = finishAudit, requestData) {
  let result;
  const id = randomUUID();
  const evidence = '.test-workbench/data/audit/' + id + '.json';
  const file = path.join(root, evidence);
  const record = { operation_id: id, started_at: new Date().toISOString(), evidence,
    operation: 'unknown', status: 'DENIED', checks: [] };
  // Never persist raw arguments, client errors, connection strings or credentials.
  const providers = ['mysql', 'redis'];
  const valid = args[0] === 'health' && (args.length === 1 ||
    (args.length === 2 && providers.includes(args[1])));
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    if (requestData || ['mysql','redis'].includes(args[0])) {
      let requestSpec=requestData;
      if (!requestSpec) {
        const [provider,action,flag,name,dry]=args;
        let input;
        if(provider==='mysql') input=request(args,root,record);
        else {
          check(require('./data/redis-plan').commands.includes(action) && flag==='--input' &&
            (args.length===4 || (args.length===5 && dry==='--dry-run')), 'INVALID_COMMAND');
          input=inputFile(root,name);
        }
        requestSpec={provider,action,input,dryRun:dry==='--dry-run',purpose:'cli'};
      }
      const {purpose,provider,action,dryRun=false}=requestSpec;
      check(!requestData || ['prepare','query','verify','diagnose','cleanup'].includes(purpose),'INVALID_PURPOSE');
      check(['mysql','redis'].includes(provider) && typeof dryRun==='boolean','INVALID_PROVIDER');
      const adapter=provider==='mysql'?require('./data/mysql-plan'):require('./data/redis-plan');
      check(adapter.commands.includes(action),'INVALID_COMMAND');
      record.operation=provider+'.'+action;
      record.purpose=purpose;
      record.dry_run=dryRun;
      const config=load(root);
      record.environment_ref='market-admin-test';
      const encoded=JSON.stringify(requestSpec.input,(_,value)=>{
        check(value!==undefined && typeof value!=='function' && typeof value!=='symbol' &&
          (typeof value!=='number' || Number.isFinite(value)), 'INVALID_INPUT');
        return value;
      });
      check(encoded && Buffer.byteLength(encoded)<=1048576,'INVALID_INPUT');
      const input=JSON.parse(encoded);
      check(input && typeof input==='object' && !Array.isArray(input));
      const profile=require('./data/config').targets(provider,config.env);
      if(profile.missing) record.missing=profile.missing;
      const prepared=measure('data.prepare', () => adapter.plan(action,input,config,record));
      const write=provider==='mysql'?!!prepared.steps:prepared.items.some(x=>x.write);
      check(!write || ['cli','prepare','cleanup'].includes(purpose),'READ_ONLY_PURPOSE');
      check(!requestData || config.env.DATA_ENVIRONMENT==='market-admin-test','ENVIRONMENT_DENIED');
      check(!dryRun || provider==='redis' || write,'INVALID_COMMAND');
      record.status='IN_PROGRESS';
      fs.writeFileSync(file, JSON.stringify(record), { flag: 'wx', mode: 0o600, flush:true });
      const stage = dryRun ? 'data.prepare' : purpose === 'cleanup' ? 'data.cleanup' : write ? 'data.write' : 'data.readback';
      result=await measure(stage, () => provider==='mysql'?execute(prepared,record,connect):require('./data/redis').execute(prepared,record,connect));
      if(record.status==='IN_PROGRESS') record.status='SUCCEEDED';
    } else if (valid) {
      record.operation = 'health';
      const config = load(root);
      record.environment_ref = 'market-admin-test';
      record.status = 'IN_PROGRESS';
      fs.writeFileSync(file, JSON.stringify(record), { flag: 'wx', mode: 0o600 });
      const selected = args.length === 1 ? providers : [args[1]];
      record.checks = await Promise.all(selected.map(p => health(p, config)));
      record.status = record.checks.every(x => x.status === 'READY') ? 'SUCCEEDED' : 'FAILED';
    } else record.error = 'INVALID_COMMAND';
  } catch (e) {
    const running = record.status === 'IN_PROGRESS';
    record.status = e instanceof DataError ? e.status : e.message === 'ENVIRONMENT_DENIED' ? 'DENIED' : 'FAILED';
    record.error = e instanceof DataError ? e.message : running ? 'EXECUTION_FAILED' :
      ['ENVIRONMENT_DENIED', 'INVALID_TIMEOUT', 'LINKED_CONFIG'].includes(e.message)
        ? e.message : e.code === 'ENOENT' ? 'PROJECT_ENV_MISSING' : 'SETUP_FAILED';
  }
  // Hints are fixed strings, never derived from SQL, endpoints, credentials or driver messages.
  const hints={
    PROJECT_ENV_MISSING:'请从项目 .env.example 创建本地 .env。MySQL 仅填 TEST_DATABASE_URL 或 TEST_DB_HOST/PORT/USER/PASSWORD/NAME；Redis 填 REDIS_SERVERS 和可选 REDIS_PASS。只配置本次所需服务。',
    INVALID_TIMEOUT:'检查项目 .env 中的 DATA_TIMEOUT_MS，应为 100 到 30000 的整数毫秒。',
    LINKED_CONFIG:'请使用项目根目录下的普通 .env 文件，不能链接到其他项目。',
    MYSQL_CONFIG_MISSING:'在项目 .env 补齐 missing 所列字段，或配置 TEST_DATABASE_URL；不要混用不同配置组。',
    REDIS_CONFIG_MISSING:'在项目 .env 配置 REDIS_SERVERS，按需配置 REDIS_PASS。',
    ENVIRONMENT_DENIED:'确认当前项目确为授权测试环境，并核对 DATA_ENVIRONMENT=market-admin-test。',
    WRITE_DISABLED:'写入未获授权：停止写入，核对任务授权及本项目写入开关，不自动修改配置。',
    TARGET_DENIED:'停止写入，核对本项目测试库与 DATA_MYSQL_WRITE_TARGET。',
    TABLE_DENIED:'表未获授权；不得自动扩大 DATA_MYSQL_WRITE_TABLES。',
    SETUP_FAILED:'核对项目 .env 的地址、端口和依赖安装；按需单独执行 health mysql 或 health redis。'
  };
  if(Object.hasOwn(hints,record.error)) record.hint=hints[record.error];
  for(const item of record.checks) {
    if(item.status==='MISSING_CONFIG') item.hint=hints[item.provider==='mysql'?'MYSQL_CONFIG_MISSING':'REDIS_CONFIG_MISSING'];
    if(item.status==='INVALID_CONFIG') item.hint='核对项目 .env 对应连接格式、端口、TLS 及配置冲突，参见 docs/runtime/data-cli.md。';
    if(item.status==='FAILED') item.hint='按节点错误检查网络、认证及超时；不要在报告中展示凭证。';
  }
  record.finished_at = new Date().toISOString();
  try { await measure('evidence.persist', () => finalize(file, record)); }
  catch {
    record.execution_status = record.status;
    record.status = 'FAILED';
    record.retryable = false;
    record.audit_error = 'AUDIT_WRITE_FAILED';
    record.error ??= record.audit_error;
    try {
      const recovery = evidence + '.recovery';
      fs.writeFileSync(path.join(root, recovery), JSON.stringify(record), { flag: 'wx', mode: 0o600, flush: true });
      record.recovery_evidence = recovery;
    } catch { /* stdout still carries the transaction outcome and operation ID. */ }
  }
  return result ? { ...record, result } : record;
}
module.exports = { run };
if (require.main === module) {
  const args = process.argv.slice(2);
  if (args.length === 1 && args[0] === '--help') {
    console.log('npm run data -- health [mysql|redis]\nnpm run data -- mysql ' + commands.join('|') + ' [--input file.json | --table name] [--dry-run]\nnpm run data -- redis ' + require('./data/redis-plan').commands.join('|') + ' --input file.json [--dry-run]');
  } else run(args).then(result => {
    console.log(JSON.stringify(result, null, 2));
    process.exitCode = result.status === 'SUCCEEDED' ? 0 : 2;
  }).catch(() => {
    console.error(JSON.stringify({ status: 'FAILED', error: 'AUDIT_WRITE_FAILED' }));
    process.exitCode = 2;
  });
}
