# 数据库入口与迁移清单

适用于本项目 MySQL、Redis 操作。清单区分运行入口、兼容代码、离线资料和本机证据，不把源码存在、驱动安装、健康检查或历史实测当成本轮授权。普通页面测试无需连接任何数据库；只用 MySQL 时不探测 Redis，反之亦然。

## 按任务选入口

| 要做什么 | 使用方式 | 限制 |
|---|---|---|
| 检查某个数据源 | `npm run --silent data -- health mysql` 或 `npm run --silent data -- health redis` | `health` 不带参数才检查两者；会真实连接，不是离线自检。 |
| 查询表结构、母本、结果，或按授权写入 | [数据 CLI](data-cli.md)；Redis 见 [Redis CLI](redis-cli.md) | 项目内相对 JSON 输入；写前预览，精确限定目标、预期和恢复依据。禁止原始命令透传。 |
| Agent 多步准备、验证、诊断、清理 | [统一会话](agent-data.md) `operate(provider,action,input,{purpose,dryRun})` | 与 CLI 共用计划和审计；query、verify、diagnose 只读，prepare、cleanup 也不产生授权。 |
| 已有用例补充断言 | [assert-data](data-assertions.md) | Task 与 Run 均须显式允许 `db-read`。不替代用户操作、独立预期或业务最终记录。 |
| 准备可回收样本 | [Run fixture](data-fixtures.md) 用 UUID 租约列；[withOwnedRows](agent-data.md) 用预分配完整主键或显式唯一键 | 准备前核对[业务质量](business-like-test-data.md)，只读回写入库。没有可靠所有权则停止，不能仅凭日期或简短前缀清理。 |
| 异常、中断或过期复查 | [恢复分流](fixture-crash-recovery.md) | 先核对回执和实际副作用；Run 清单、独立租约、CLI 审计不能交叉恢复。 |

使用项目根目录普通 `.env`，Node.js 22/24 和本项目锁定依赖。MySQL 依次选择 `TEST_DATABASE_URL`、`TEST_DB_*`、兼容 `DB_*`，不混搭；Redis 使用 `REDIS_SERVERS`、`REDIS_PASS` 或兼容组合，完整规则见 [连接配置](data-cli.md#连接配置)。显式确认 `DATA_ENVIRONMENT=market-admin-test` 及目标归属。写权限与连接分开管理，限本轮授权；缺配置、目标不符、不可确认提交或审计异常时停止受影响操作，保留脱敏错误码与操作号。不能转用其他项目、MCP、历史环境快照、系统数据库客户端或临时驱动绕过。

## 迁移、保留和废弃

下表是源码范围的索引，`scripts/`、`test/` 下的研发工具不要求出现在安装目录。迁移仅说明接入方式，不证明旧场景仍有可用业务数据或已完成真机验收。

| 范围 | 处置 | 使用边界 |
|---|---|---|
| `tools/data/config.js`、`clients.js`、`health.js`、`mysql*.js`、`redis*.js` | 保留，统一连接边界 | 配置解析、驱动创建、健康检查、计划与执行分层。仅公共客户端创建 mysql2 / ioredis 业务连接；业务脚本不直接调用客户端。业务 Redis 的 Key、路由、编码复用[映射模块](redis-business.md)。 |
| `tools/data-cli.js`、`tools/data/session.js`、`owned-rows.js`、`tools/data-assertion.js` | 保留，优先入口 | 结构化参数、权限、事务或逐键结果与审计。`tools/business/` 只编排业务；[单书剧专项](../test-data/control/client-pre-roi.md) 由业务刷新生成缓存，禁写预期值。 |
| `tools/database.js`、`tools/playwright-runner.js`、`tools/runtime-readiness.js` | 迁移，保留既有动作名 | `db-query` 仍是受限参数化 SQL 只读兼容层，不承诺与结构化查询完全等价。旧 `db-write` 只接受可转成结构化请求的占位符 INSERT、UPDATE、DELETE；不接受 REPLACE、表达式、全表写或不受支持的谓词。要求任务能力、环境写模式及项目写入保护同时满足。旧配置不得另选连接。 |
| `tools/data-fixtures.js`、`fixture-quality.js`、`fixture-cli.js`、`run-fixture-recovery.js` | 迁移，保留 Run 生命周期与独立清单 | 沿用原冻结配方与质量检查，真实准备和恢复同时核对本项目授权、目标、映射、行数及事务表。历史环境名只用于匹配受约束的策略，不是第二套连接。命名 reader 不可改指另一数据库。离线 SQLite 测试适配不是业务连接。 |
| `scripts/project-data.js`、`ad-book-needle-report.js`、`verify-drama-fixtures.js`、`verify-fixture-crash.js`、`verify-external-review-cleanup.js` | 迁移，保留专项用途 | 按项目目标及有效清单复核；不能凭旧日期、报告或名称前缀接管历史行。部分工具会写库或触发真实流程，不作为安装自检。 |
| `scripts/` 的 `execute-top-drama-account-dedup.js`、`execute-top-drama-high-gaps.cjs`、`rerun-top-drama-three.cjs`、`report-top-drama.js`、`verify-top-drama-filter-metrics.cjs`，以及 `update-top-drama-` 下列后缀：`date-single.js`、`delivery-multi.js`、`effectiveness-scope.js`、`filter-scope.js`、`roi-scope.js` | 迁移，保留原场景清理核验 | 复用项目策略与租约计数，不保留独立 mysql2 连接。历史样本、脚本日期和本机文件不构成当前执行依据。 |
| `scripts/verify-task-fixtures.js`、`test/` | 保留为测试 | 离线测试替身不代表真实服务。`mysql-isolated.cjs`、`redis-isolated.cjs` 复用客户端创建独立验证连接，须另有专项授权；不可借探针访问业务表或键，不加入普通测试前置。 |
| `scripts/` 历史看板、绑定和重跑脚本 | 仅保留历史用途 | 生成 `db-query` 动作或调用兼容 API 不等于创建数据库连接。依赖当时页面会话、任务实例或产物的脚本不是通用入口，不应复制到新业务或安装目录。 |
| `ops-tools/` 业务模块、目录清单 | 保留独立业务操作；废弃旧 SQL 执行指引 | 后台 HTTP / Job 调用不是数据库连接，授权单独判断。`market_admin.seed_project_day` 是旧 SQL 生成资料，不作为执行入口，不转交 MCP 执行。新造数转为[项目配方](../test-data/execution.md)。Python、业务源码、Java 和数据库命令行不是 Node 数据工具的运行前提。 |
| 本地临时造数、查库、清理、Redis 观察脚本及 SQL 导出 | 废弃为执行入口，保留原证据 | 仅按路径类别盘点，不读取或分发具体账号、路径、配置和业务行；历史脚本不能自动恢复。需要复用逻辑时先审阅来源，迁移为结构化请求和受控清单。 |
| 本地安装副本、依赖缓存、虚拟环境、源码快照、历史输出与构建目录 | 排除于运行源与发版输入之外 | 其中同名驱动、第三方适配器和早期脚本不是项目活动入口；不改写、批删或从中读取凭证。安装包不携带本地 `.env`、审计、租约和业务实例。 |

## 维护检查

新增调用先看是否可由现有结构化操作实现。缺能力时扩展公共工具及授权、脱敏和回归，不在场景里新建连接。检查驱动引入、连接或连接池构造、私自解析配置、原始命令执行及历史脚本引用，区分真连接、SQL 文本、测试替身和第三方依赖。连接实现、业务配方、安装和恢复分别维护；技能引用本清单，不重复复制连接配置。只在本地任务中保存实际值；可分享报告只列操作号、脱敏预期与实际、验证结果和残留风险。
