# 公共造数执行

模块配方提供业务语义；[统一入口](../runtime/database-inventory.md)负责连接、事务、授权和证据。Run 使用原有 `tools/data-fixtures.js`、`tools/fixture-quality.js`；独立准备脚本只编排 [CLI](../runtime/data-cli.md) 或 [operate](../runtime/agent-data.md)。旧任务和本轮租约使用不同清单，不交叉清理。

## 使用现有 fixture

按[fixture配置](../runtime/data-fixtures.md)将模块配方转成 TestTask 的 `data_fixtures`，环境声明允许的表、母本修改白名单、业务标识、关联及唯一性约束。配置形状见[业务质量示例](../examples/business-like-fixtures.example.json)。逻辑表映射到本轮核实的实际表，按父对象到关联行的顺序准备。

使用 `fixture_policy.require_business_quality: true` 和 `readiness_mode: direct-database`。通过现有任务/Run执行流程创建、回读并精确清理；`npm run fixtures -- cleanup <task.yaml> <environment.json> <manifest.json>` 用于已有清单恢复清理，未完成Run按[异常恢复](../runtime/fixture-crash-recovery.md)处理。

该提供器要求目标表已有可用租约字段，具体条件见fixture配置。模块配方本身不是可直接传给执行器的Task，不包含本轮连接和账号值。

## 使用本地参数化脚本

目标表没有 UUID 租约列时，如果可以预分配、查重并独占完整主键或明确授权的完整唯一键，用 `withOwnedRows` 管理新增行，按不可变身份逆序清理。更新必须同时限定本轮身份和旧状态，并设置 `expected`；重新查询写入库验证。无法证明归属时不写。脚本放在 `.test-workbench/<任务>/test-data/`，仅编排结构化请求，不直接导入驱动、加载其他配置或执行旧 SQL。示例及清单见[统一数据会话](../runtime/agent-data.md)。

将账号、母本、标识、身份和隔离的实际核验分别保存为证据，并按[业务资源声明](../runtime/business-like-test-data.md#已由外部脚本准备的数据)登记 `kind: business-test-data`。外部脚本不绕过基本质量检查，也不代写被测规则、最终任务或动作记录。

通用能力不足时扩展公共工具；模块特有表名、公式和业务编码留在配方或项目配置。数据准备完成后交回正常黑盒测试流程。
