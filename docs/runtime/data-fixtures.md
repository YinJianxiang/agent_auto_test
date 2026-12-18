# 框架级自动造数

日期：2026-09-28。核心代码：`tools/data-fixtures.js`；调用入口：普通 `executeRun`。不是某条需求专用脚本。

## 使用边界

本页只说明 TestTask/Run 的 `data_fixtures`，与 [Agent 新增行租约](agent-data.md)不是同一清单。新任务按[入口清单](database-inventory.md)选择，旧 Run 按原冻结定义执行和恢复；不要把独立清理脚本的 SQL 当成任务权限。

当前提供通用MySQL/InnoDB行数据提供器：项目声明逻辑表到实际表的映射，TestTask声明数据行、依赖引用和就绪查询。框架负责插入、验证、供用例引用、清理和异常恢复。没有把某个业务的表名、日期、接口或剧ID写进核心。

框架不会从模糊需求猜字段含义，也不自动修改表结构。项目仍需提供经过核实的表约束和测试数据配方。表须已有可存UUID的租约字段（char/varchar至少36字符），用于精确标识本次创建的数据；没有可用隔离字段时不能直接使用这个提供器。

这是“按配方自动创建隔离数据”，不是所有需求自动推导造数方案。声明的fixture每次运行都会新建，不会因为查到旧数据就跳过；现有数据发现能力由`data-preconditions.js`提供，两者用途不同。

真实业务流程按[数据准备要求](business-like-test-data.md)启用`fixture_policy.require_business_quality`，保留有效母本、修改白名单、字段格式、账号关联及标识查重。业务读取端检查可选，默认按准备数据、配置规则、触发、核对最终记录执行。本文下方简单合成示例不能直接证明真实业务触发；外部脚本准备的数据也需核对基本质量。

## 环境配置

以下是独立示例，须将目标和表映射替换为已核实的测试环境，不是可直接套用到业务数据库的配置：

```yaml
database_mode: read-write
database:
  driver: mysql
fixture_policy:
  enabled: true
  environment: test
  target:
    host: 127.0.0.1
    port: 3306
    database: fixture_test
  tables:
    customer:
      name: test_customers
      lease_column: fixture_lease
    order:
      name: test_orders
      lease_column: fixture_lease
```

连接仅从[项目配置](data-cli.md#连接配置)解析，示例 `target` 只核对 host、port、database，不提供凭证。真实写入及恢复要求 `.env` 的环境、`DATA_MYSQL_WRITE`、`DATA_MYSQL_WRITE_TARGET`、`DATA_MYSQL_WRITE_TABLES` 和行数上限与本轮授权一致；表策略、Task 权限不能代替这些限制。新任务使用 `environment_ref: market-admin-test`；旧 `*-test` 仅在原环境策略与数据库定义通过一致性检查、目标相同时兼容。不要在环境对象中设置 `url`、`urlFromEnv` 或额外连接选项。连接后核对当前库、元数据可见性、事务引擎、可用行身份和租约列类型。

## TestTask中的通用配方

把以下字段放入正常TestTask，case_source、selection、actors等仍按原流程配置：

```yaml
execution_policy:
  allowed: [test-data-create, direct-db-write, db-read]
  forbidden: []
data_fixtures:
  - id: buyer
    table: customer
    generated_id: id
    rows:
      - name: '${FIXTURE:row}'
  - id: purchase
    table: order
    generated_id: id
    rows:
      - customer_id: '${FIXTURE:fixtures.buyer.rows.0.id}'
        amount: 12.5
    checks:
      - sql: 'SELECT id FROM test_orders WHERE fixture_lease = ? AND amount = ?'
        params: ['${FIXTURE:lease}', 12.5]
        rowCount: 1
```

- 按数组顺序创建，按相反顺序清理，适合父表→子表外键依赖。
- `generated_id`可选，指定数据库自动生成的主键列；行内不能同时手工提供该列。读取insertId并回读实际字段确认，未得到有效ID则回滚。超出JS安全整数范围的数值ID拒绝使用，避免关联错行。
- 无自增键时可直接为文本主键提供`${FIXTURE:row}`。`${FIXTURE:lease}`是当前运行UUID；`row`还包含fixture ID和行号。
- 字段值使用参数化INSERT，只新增，不REPLACE、不UPDATE旧业务行。
- 就绪检查仅接受只读SQL及参数，当前校验结果行数。金额等字段可写入WHERE使返回行数同时证明条件。
- 造数定义参与TestTask revision；运行前核对任务和Run版本、授权、用例可执行性，避免变更配方后沿用旧运行。

## 测试动作引用

运行器将fixture结果放入已有RESULT上下文，各用例得到独立拷贝：

```json
{
  "action": "db-query",
  "sql": "SELECT id FROM test_orders WHERE id = ? AND customer_id = ?",
  "params": ["${RESULT:fixtures.purchase.rows.0.id}", "${RESULT:fixtures.buyer.rows.0.id}"],
  "expect": {"rowCount": 1}
}
```

也可以在UI输入或API参数中引用同样的值。UI写入、API写入等原有能力仍需分别声明。fixture ID使用非敏感名称，避免结果脱敏把名称当作凭证字段。

## 执行与恢复

正常命令不变：

```powershell
npm run execute -- --run <run.yaml> --dry-run
npm run execute -- --run <run.yaml>
```

dry-run只输出配置计划，不连接数据库、不造数。真实执行链路：

```text
任务/环境检查 → 持久化lease意图 → 事务插入 → 回读字段核对 → 提交
→ 相同写入库的新连接回读及普通检查 → 测试动作 → 按lease逆序清理 → 复核无残留
```

清单位于 Run 目录的 `data-fixtures/<lease>.json`，状态依次为 intent/prepared/running/cleaning/cleaned；异常留下 cleanup-failed 及必要恢复信息。清单不保存密码，但 `data_snapshot` 可能包含实际写入行和母本字段，须按敏感本地证据保管。进程被强杀后先按[异常恢复](fixture-crash-recovery.md)执行 `npm run fixtures -- recover-run <run.yaml> <environment.json>`；下列旧命令仅用于单清单，不更新 Run：

```powershell
node tools/fixture-cli.js cleanup <task.yaml> <environment.json> <manifest.json>
```

恢复会复核配方hash、数据库目标hash、表映射和lease。清理仅DELETE本lease拥有的行，不使用日期范围、宽泛LIKE或全表删除；活跃进程持锁时拒绝恢复。重试恢复幂等。运行器在清理未完成时不允许把Run标记完成。

## 已验证与尚未覆盖

默认造数模式为`fixture_policy.readiness_mode: direct-database`：事务写入明确配置的测试数据库，提交后仍通过相同数据库连接配置回读。普通`checks`在该库执行；带`reader`的遗留检查跳过并写入清单，不连接其他读取端。框架不主动写ADB、等同步或改变被测业务的数据源。仅在用户明确要求时审阅 `business-readers` 模式。兼容命名 reader 仍须满足同一项目目标与连接约束，不能借此切到外部数据库。

60项测试通过。其中通用fixture测试通过SQLite执行真实INSERT/SELECT/DELETE、事务、外键和唯一键，模拟MySQL元信息/连接层。覆盖多表依赖、自增ID引用、隔离、业务键冲突回滚、就绪失败、执行失败、清理失败恢复、锁与配置拒绝。没有声称真实MySQL驱动/服务器或ADB已通过集成验收。

当前支持一个任务的一套写入连接和事务表；不支持自动建表、API造数提供器、跨库事务、自动触发业务Job，以及业务程序把lease标记改掉后的自动回收。ADB同步不属于默认造数流程；最终业务结果仍由实际触发后的记录验收，写入成功不直接算业务通过。

因此报表ADB自动造数OPT-035仍未完成，但不会再阻碍其他具备可写测试InnoDB表和隔离字段的项目使用通用框架能力。
## 本地数据追溯补充（2026-10-29）

既有Run的本地fixture清单新增`policy_hash`、`data_snapshot`和`cleanup`。快照逐fixture保存母本定位与复制值、覆盖值、实际写入行（含生成键）、约束及关联声明、写入库核验和已执行check计数。事务提交前保存实际生成键；提交后继续通过新连接回读写入库。

清理核验成功记录`cleanup.status: verified`及`remaining_rows: 0`；失败记录`failed`及未知剩余数量，不能伪报0。准备或业务执行失败后即使清理成功，仍保存`failure_code`。新清单恢复时核对质量策略hash，策略变化则拒绝连接；旧清单保持兼容，继续检查目标、配方和表映射。

独立业务预期继续来自已审阅用例及本地配方实例，不能由实际写入行或响应回填。声明及写入核验不能代替业务语义审阅或最终业务记录验收。实际账号、母本和参数只保存在本地证据目录，不进入知识库、经验库或发布包。
