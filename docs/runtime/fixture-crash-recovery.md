# 中断后的造数清理与Run恢复

2026-10-09：完成单机、造数已提交后子进程强杀的真实MySQL演练。

## 先按清单分流

先停止同批次新增、更新和重提；保留操作 ID、事务状态、Run/租约、目标摘要和必要的脱敏差异。核对进程是否仍在运行、当前 `.env` 是否指向原授权目标，先用只读查询确认实际副作用。缺少清单、身份或目标不符时只报告，不自动删改。**以下清单不可互换。**

| 来源 | 核验与恢复 |
|---|---|
| Run 的 `data-fixtures/<lease>.json` | 按下文 `recover-run` 核对原 Run、冻结任务、策略及租约。不要另建任务重跑造数。 |
| `withOwnedRows` 的 `.test-workbench/data/leases/<id>.json` | 核对目标、`identities`、`operations` 与现状。仅 `CLEANED` 表示删除并回读成功；`INTENT`、`ACTIVE`、`CLEANING`、`RECONCILE` 均须先核查。确认仍是本轮独占行后，按[会话清理示例](agent-data.md)逆序精确删除，每项 `expected:1`，另连写入库按完整键复查；若本就为空则记录现状，不补写、不假造旧清单成功。 |
| [MySQL CLI](data-cli.md) / `operate` 单次写入 | 审计在 `.test-workbench/data/audit/<operation_id>.json`，不含足以恢复的完整原值。`COMMITTED` 即使伴随审计失败也不能再提交；`COMMIT_UNKNOWN`、`ROLLBACK_UNKNOWN`、`IN_PROGRESS`、审计缺失或 `retryable:false` 禁止自动重放。核对回执、可用的 `.recovery` 和精确键。仅在有授权且有可信原值和并发保护时另行审阅补偿；不能用脱敏快照反写。 |
| [Redis](redis-cli.md) | 批次非原子，逐节点、库、精确物理键区分已执行、跳过、部分成功及 `WRITE_UNKNOWN`。只清理本轮独占且已核实的临时键，禁止按扫描结果批删。业务缓存记录最后一次观测时间和 PTTL，到期后复查 `TYPE=none`、`PTTL=-2`；未到期不算已恢复，若被刷新先核对原因。 |

清理成功仅表示对应资源已核验；业务任务、媒体动作或缓存并不会因 MySQL 删除而一并撤销。故障报告列出未核验项、残留、后续检查条件，不携带凭证或完整行。

## Run 使用入口

```powershell
npm run fixtures -- recover-run <run.yaml> <environment.json>
```

命令读取Run对应的冻结任务与run目录内全部fixture manifest，校验任务版本、Run归属、数据配方、目标数据库和表映射，再按各自UUID清理。环境仍必须为已授权的测试目标；凭据沿用.env，不能把生产库当测试环境恢复。

恢复不会自动重跑用例。清理成功后，Run为interrupted，未结束的attempt为ERROR，data_fixtures为cleaned，cursor.reconcile_required=true。保留已完成attempt结果和原有checkpoint，不把清理成功当作测试通过。需先核对业务副作用，再决定新建Run；未核对时标准入口拒绝直接续跑。

拒绝清理仍存活进程持有的数据；拒绝清单属于其他Run、任务定义变化、数据库目标不匹配。恢复失败保留 cleanup-failed 及 Run error；排除未决提交、核清残留和权限后才可人工再次恢复，不能自动重试。重复成功恢复不会重复插入数据。

旧的 `cleanup <task> <environment> <manifest>` 仍保留为单清单工具，它不更新Run，标准任务优先用recover-run。没有manifest时拒绝猜测数据归属，不执行广泛删除。

## 专项脚本

源码仓库 `scripts/ad-book-needle-report.js` 有独立清单，不交给 `recover-run`。先核对原日期、目标、随机租约、实际行身份及提交回执；只对脚本接受的本轮清单执行对应核验和清理。旧版无完整身份的前缀不能迁移成所有权。MySQL 独立探针的随机表按[数据 CLI](data-cli.md)记录的专用日志及所有权标记单独核对，不使用业务表清理流程。

## 历史真实验收

脚本：`node scripts/verify-fixture-crash.js`。它创建受控子进程，使用共享造数模块及Run/Attempt状态；本次不启动业务浏览器，也未调用业务写接口。

1. 父流程创建4行独立对照数据。
2. 子流程提交4行测试数据并开始attempt；进程存活时恢复被拒绝。
3. 父流程仅对自己启动的子进程执行强制结束，确认提交的4行仍存在。
4. 残留锁阻止直接再次造数。
5. recover-run清理子流程4行，独立对照组仍为4行。
6. 重复恢复成功；Run保持中断错误，直接start-attempt被拒绝。
7. 父流程最后清理对照组；独立查询确认两组总残留0。CLI recover-run也实际验证。

历史演练的报告和 Run 仅保存在当时的本地工作区；当时本地 76/76 测试通过，覆盖恢复失败后重试、外来 Run 清单、存活进程保护、Run 状态与幂等恢复。历史结果不代表当前目标或本轮恢复已通过。

## 剩余范围

这不是后台自动监控或无人工核对的断点续跑。未完成跨机器/PID复用识别、多个恢复进程争抢陈旧锁、恢复自身被强杀、数据库提交瞬间断电以及业务UI/API副作用后的恢复演练。Windows状态文件偶发EPERM也尚未在本项修复。OPT-015和OPT-035保留部分完成，单机已提交造数的恢复与Run同步单独记录为OPT-038完成。
