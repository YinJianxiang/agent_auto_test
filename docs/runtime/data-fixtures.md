# 框架级自动造数

日期：2026-09-28。核心代码：`tools/data-fixtures.js`；调用入口：普通 `executeRun`。不是某条需求专用脚本。

## 使用边界

当前提供通用MySQL/InnoDB行数据提供器：项目声明逻辑表到实际表的映射，TestTask声明数据行、依赖引用和就绪查询。框架负责插入、验证、供用例引用、清理和异常恢复。没有把某个业务的表名、日期、接口或剧ID写进核心。

框架不会从模糊需求猜字段含义，也不自动修改表结构。项目仍需提供经过核实的表约束和测试数据配方。表须已有可存UUID的租约字段（char/varchar至少36字符），用于精确标识本次创建的数据；没有可用隔离字段时不能直接使用这个提供器。

这是“按配方自动创建隔离数据”，不是所有需求自动推导造数方案。声明的fixture每次运行都会新建，不会因为查到旧数据就跳过；现有数据发现能力由`data-preconditions.js`提供，两者用途不同。

## 环境配置

以下是独立示例，须将目标和表映射替换为已核实的测试环境，不是可直接套用到业务数据库的配置：

```yaml
database_mode: read-write
database:
  host: 127.0.0.1
  port: 3306
  database: fixture_test
  userFromEnv: FIXTURE_DB_USER
  passwordFromEnv: FIXTURE_DB_PASSWORD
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

连接配置解析后的host/port/database必须与目标完全一致；连接后再核对`SELECT DATABASE()`、InnoDB引擎和租约列类型。拒绝连接URL模式，不把驱动URL选项带入造数路径。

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
→ 新连接确认可见及就绪检查 → 测试动作 → 按lease逆序清理 → 复核无残留
```

清单位于Run目录的`data-fixtures/<lease>.json`，状态依次为intent/prepared/running/cleaning/cleaned；异常留下cleanup-failed及必要恢复信息，不保存数据库密码或完整业务数据。进程被强杀后清单不会自动消失，下次执行会要求恢复。

```powershell
node tools/fixture-cli.js cleanup <task.yaml> <environment.json> <manifest.json>
```

恢复会复核配方hash、数据库目标hash、表映射和lease。清理仅DELETE本lease拥有的行，不使用日期范围、宽泛LIKE或全表删除；活跃进程持锁时拒绝恢复。重试恢复幂等。运行器在清理未完成时不允许把Run标记完成。

## 已验证与尚未覆盖

60项测试通过。其中通用fixture测试通过SQLite执行真实INSERT/SELECT/DELETE、事务、外键和唯一键，模拟MySQL元信息/连接层。覆盖多表依赖、自增ID引用、隔离、业务键冲突回滚、就绪失败、执行失败、清理失败恢复、锁与配置拒绝。没有声称真实MySQL驱动/服务器或ADB已通过集成验收。

当前仅支持一个任务的一套数据库连接和事务表；不支持自动建表、API造数提供器、跨库事务、ADB同步等待、自动触发业务Job，以及业务程序把lease标记改掉后的自动回收。各项目接入时应验证这些边界，尤其是读写分离/ADB同步：写库回读成功不代表业务接口可见。

因此报表ADB自动造数OPT-035仍未完成，但不会再阻碍其他具备可写测试InnoDB表和隔离字段的项目使用通用框架能力。
