# Agent 按需调用数据工具

已有 fixture、db-query 使用[兼容入口](database-inventory.md)，不必为普通用例批量新增断言；不兼容的目标配置和 SQL 需单独审阅。仅在任务授权内，根据需求选取数据源：造数和准备只查写入库；执行优先验收最终业务结果；缓存是被测对象或明确要求诊断时才读 Redis。无需为普通用例做双库健康检查。新用例补充核验用 [assert-data](data-assertions.md)，它不分发写入。Agent 准备和诊断可直接使用 [CLI](data-cli.md) 或下列项目内 Node 入口，提交相同 JSON，走同一计划、超时、权限和审计。不接其他项目配置或服务。用途不是授权，须先复核当前任务与环境。

## 查询、创建、修改与清理

示例为本地准备脚本片段，假设已有隔离测试表 demo_items，id 是字符串主键。不要照搬到共享表。项目根目录加载模块，在 async 函数中调用：

```js
const {operate}=require('./tools/data/session');
const {withOwnedRows}=require('./tools/data/owned-rows');
const id=require('node:crypto').randomUUID();
const table='demo_items';
const before=await operate('mysql','query',{table,columns:['id'],where:{id},limit:1});
if(before.status!=='SUCCEEDED'||before.result.rowCount)throw Error('NOT_ISOLATED');
await withOwnedRows([{table,row:{id,state:'new'},identity:{id}}],async()=>{
  const update=await operate('mysql','update',{table,where:{id,state:'new'},values:{state:'ready'},expected:1},{purpose:'prepare'});
  if(update.status!=='SUCCEEDED'||update.transaction!=='COMMITTED')throw Error('UPDATE_UNVERIFIED');
  const result=await operate('mysql','query',{table,columns:['state'],where:{id},limit:1},{purpose:'verify'});
  if(result.status!=='SUCCEEDED'||result.result.truncated||result.result.rows[0]?.state!=='ready')throw Error('VERIFY_FAILED');
}); // finally 逆序事务删除，每行 expected=1，另连写库查询确认为空
```

- 通用调用：`operate(provider,action,input,{purpose,dryRun})`，`purpose` 默认 query。query、verify、diagnose 禁写（包括混合 Redis batch）；prepare、cleanup 仍受全部授权控制。项目 `.env` 显式 `DATA_ENVIRONMENT=market-admin-test`。先 dryRun 预览写入；预览不检查线上索引或实际影响行数。MySQL 只对写请求支持预览。
- withOwnedRows 仅用于预先分配、可唯一识别且不会被其他人复用的新增记录。identity 包含全主键或已显式配置的完整唯一键，可加不可变的租约、身份、业务线限定，不得放凭证。已有记录不可接管。不要用该函数包装对既有数据的修改。确认无冲突、母本、隔离及账号授权后再调用；自增及原有 fixture 的崩溃恢复继续走原工具。
- `.test-workbench/data/leases/<id>.json` 是本机敏感清单，只有定位信息、目标摘要、状态及操作号；审计见 `.test-workbench/data/audit/`。只有 CLEANED 表示已删并复查。遇到 INTENT、ACTIVE、CLEANING、RECONCILE、未知提交、部分成功、审计异常，停止重放，核对目标及逐条 ID、业务归属和现状。只对确证归属的残留用 `operate('mysql','delete',{table,where:identity,expected:1},{purpose:'cleanup'})` 后独立回读。不能证明归属则保留并上报，不按范围清空。临时 Redis 数据使用独占随机前缀、短 TTL、仅创建；核对归属后才可精确删除。不得删除共享业务缓存。

## 诊断和专项

读取精确键示例：`await operate('redis','get',{node:'auto',db:0,key:{prefix:'ABC',parts:['demo','42']},codec:'business'},{purpose:'diagnose'})`。再以物理键 `type` + `node:'all'` 交叉核对唯一分片，`pttl` 的 -2 为缺失、-1 为无过期。区分读取失败、错误类型、反序列化失败、零值与旧值。仅保存脱敏差异与 operation_id；不要把完整回执或凭证写进报告。见 [Redis CLI](redis-cli.md)、[业务路由](redis-business.md)。

[头条单书剧](../test-data/control/client-pre-roi.md) 只使用查询、业务真实触发和只读缓存比对，不用 Redis 写权限。`tools/business/pre-roi-check.js` 导出的 `verifyTwoRounds(samples,{report})` 用于经审核的隔离批次。两项各含 `baselineDate`、`baselineChannel`、`isolationReviewed:true`、`row`（当日完整合法渠道日行，含 ROW_COLUMNS、account、app_name、channel_code、active 等）和 `nextRecharge`。必须本轮先核实账号有效、关联、同类真实书剧、两轮 UV 及消耗合理、核对全量刷新影响范围。母本投放模式为空时须先核实适用档位并显式标记 `modeReviewed:true`，不修改母本。按业务日期独立核对账户、书剧和渠道，任一冲突均停止。可共存无关数据；每轮刷新前跨媒体 COUNT，存在无关行时仅在本次确获共享全量权限后传 `sharedRefreshApproval:{environment:'market-admin-test',operation:'CLIENTREFRESHPREROI',date:'当日 YYYY-MM-DD',allEligible:true,reference:'授权依据'}`，否则仅阻止全量触发并清理本轮数据。不得清空他人数据或另走单次命令规避。计数是提交前快照，不能锁定并发新增，应安排合适的测试窗口。report 回调将脱敏阶段回执留在本轮 output，不要记录完整样本。自动流程：核对同类母本与键初态 → 插入 → 读回独立复算 → 一次刷新及限次只读观测 → 更新本轮付费 UV → 再复算和刷新 → 清理。不要在编排外另行刷新。无主键源表须显式配置 `DATA_MYSQL_UNIQUE_INDEXES=ad_advertiser_client_pay_channel_day:uk_cdate_channel_code`，另需目标绑定、表授权及写开关。业务产生的总键与系统键记录到期时间，等待自然过期后按原键复查，业务缓存消失前不复用同书。事务清理不能代替缓存复查。
