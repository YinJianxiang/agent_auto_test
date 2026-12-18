---
name: test-data
description: 准备业务测试数据或复用已有造数方法时，按模块选择配方，使用公共fixture工具执行并保存本地证据。
---

MySQL、Redis 按需使用[项目 CLI](../../docs/runtime/data-cli.md)或[统一数据会话](../../docs/runtime/agent-data.md)，保留已有 Run fixture。只用本项目 `.env`，不直连驱动、不借用外部项目、MCP、旧脚本或其配置。入口选择与兼容限制见[清单](../../docs/runtime/database-inventory.md)。权限不足、环境不符、身份不明时停止依赖操作，禁止自行改授权或改用旧连接。

在项目根目录执行。先读[共用造数边界](../../docs/runtime/business-like-test-data.md)，再从[模块索引](../../docs/test-data/README.md)选择配方；按功能、业务线和版本匹配，不能仅凭媒体相同套用。

1. 阅读目标模块配方及其引用的业务规则。完成条件：明确适用范围、来源版本、母本筛选、输入参数、必要关联、修改字段和当前缺口。无匹配时在模块目录补充有来源的方法，未核实的表或公式保留缺口。
2. 将配方实例化到本地 `.test-workbench/<任务>/test-data/`：记录模块配方路径、版本依据、用例关联、实际参数、独立预期、写入清单及清理要求。现有账号和母本重新核验；历史配方不证明本轮资源有效。
3. 按[公共执行说明](../../docs/test-data/execution.md)选择 Run fixture，或在本轮本地脚本中调用 `operate`、`withOwnedRows`。写前核对目标和白名单、预览、记录完整定位条件、预期行数及清理计划。默认 `fixture_policy.readiness_mode: direct-database`，只回读授权测试写入库；不写 ADB、不等同步、不增加读取端或 Redis 检查。规则通过用户操作创建，最终任务与动作记录由业务触发产生。
4. 数据保存及账号、母本、业务标识、身份关联、隔离核验完成后，登记业务数据资源，再交回测试流程配置规则、触发、核对最终记录。写入成功只表示数据准备完成。中断后核对本地清单与实际写入，清理按原清单执行。

业务规则保存在知识库，模块配方引用规则；连接、事务、回读、清理由公共工具实现。实际数据和运行证据仅留本地。新增配方按[配方维护约定](../../docs/test-data/README.md#新增或更新配方)登记，避免复制一套模块专用数据库框架。

仅当缓存为被测对象或明确授权诊断时，读精确物理键、分片、类型、值及 PTTL；头条付费单书剧见[配方](../../docs/test-data/control/client-pre-roi.md)，禁止写入预期值代替业务刷新。提交不明、审计失败或中断时按[清单分流](../../docs/runtime/fixture-crash-recovery.md)，不重放、不按前缀批删。

准备数据按[接近业务实际的造数流程](../../docs/runtime/business-like-test-data.md)核验有效隔离账号、同类型母本、必要关联、业务ID及隔离范围。业务数据资源声明`kind: business-test-data`；规则等被测对象通过正常用户流程创建。实例和清理记录按[测试数据边界](../../docs/experience-workflow.md#测试数据边界)留在本地。
