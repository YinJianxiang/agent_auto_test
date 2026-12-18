# 数据工具：健康检查、MySQL 与 Redis 操作

先按[入口清单](database-inventory.md)选择任务、数据源和权限。Agent 脚本直接调用[统一数据会话](agent-data.md)，与 CLI 使用相同结构化输入；用例补充核验见[只读断言](data-assertions.md)。Redis 命令、JSON 示例及授权见 [Redis CLI](redis-cli.md)，业务分片及序列化见 [Redis 业务映射](redis-business.md)。

使用 Node.js 22 或 24，在项目根目录运行 `npm ci`。新安装可复制 `.env.example` 为 `.env`，已有文件只补缺失字段。数据工具只读本项目根目录的普通文件 `.env`，不使用其他项目、进程中的同名连接变量、MCP 或系统数据库客户端。

| 命令 | 检查内容 |
|---|---|
| `npm run data -- health` | 同时检查 MySQL 和全部 Redis 节点 |
| `npm run data -- health mysql` | 连接指定库并执行固定的 SELECT 1 |
| `npm run data -- health redis` | 逐节点建立连接、按配置认证并发送 PING |

脚本解析 JSON 时使用 `npm run --silent data -- health`。除健康检查外，仅开放结构化 MySQL 和 Redis 命令；拒绝原始 SQL、原始 Redis 命令、额外参数和自定义配置路径。配置文件应填写测试环境专用的最小权限账号。

## 连接配置

- `DATA_ENVIRONMENT` 仅接受 `market-admin-test`。兼容旧版 CLI 只读及健康检查时可以缺省；会话调用及写入必须显式配置。标识用于选择允许的配置，不能证明服务器的实际归属。
- `DATA_TIMEOUT_MS` 为每个节点的连接及检查超时，默认 5000，范围 100～30000。
- MySQL 依次选用 `TEST_DATABASE_URL`（格式为 `mysql://user:password@host:3306/database`，不接受查询参数）、`TEST_DB_*`、旧版 `DB_*`。字段模式要求 HOST、USER、NAME，PORT 默认 3306，PASSWORD 可空。两套字段不会拼接。密码含 # 时用引号包围字段值，URL 内用百分号编码。
- Redis 只需将 servers 填入 `REDIS_SERVERS`，pass 填入 `REDIS_PASS`。多个 `host:port` 用英文逗号或竖线分隔（业务自动路由仅接受规范竖线分簇），最多 32 个节点，IPv6 地址使用方括号。密码含 # 时用引号包围。用户名默认留空，TLS 默认关闭，按需另配 `REDIS_USERNAME` 和 `REDIS_TLS=true`。
- 兼容旧的 `REDIS_NODES` 和 `REDIS_PASSWORD` 组合。请成对填写。两组地址不一致时拒绝连接，地址相同时优先使用新组合。健康检查只验证连通性和认证。

## 检查结果

退出码 0 表示所选节点全部就绪。退出码 2 表示配置缺失、检查失败、命令被拒或审计文件写入失败。按 `checks` 查看各服务的状态和缺失字段，节点序号从 1 开始，对应配置顺序。修复后可单独检查对应服务。

每次检查的操作编号、时间、状态、节点耗时和错误类别保存在 `.test-workbench/data/audit/<操作编号>.json`。输出不包含连接地址、账号、密码、原始参数或服务器错误正文。若记录停在 IN_PROGRESS，说明检查未正常完成。

源码仓库离线测试运行 `node --test test/data-cli.test.js test/data-mysql.test.js`。只有专项双库健康检查要求两个服务均返回 READY；普通测试按需检查单个数据源，不给业务用例增加 Redis 前置。健康检查不验证写权限、业务路由或实际结果。配置或认证失败时核对本项目字段及目标，授权拒绝时说明缺口；不要输出密钥、改用外部连接或自动扩权。写入、审计或清理状态不明时按[恢复分流](fixture-crash-recovery.md)核查。

## MySQL 命令

```sh
npm run --silent data -- mysql tables
npm run --silent data -- mysql describe --table demo_items
npm run --silent data -- mysql schema --table demo_items
npm run --silent data -- mysql indexes --table demo_items
npm run --silent data -- mysql query --input query.json
npm run --silent data -- mysql insert --input insert.json --dry-run
npm run --silent data -- mysql update --input update.json --dry-run
npm run --silent data -- mysql delete --input delete.json --dry-run
npm run --silent data -- mysql batch --input batch.json --dry-run
```

输入是项目根目录内相对路径的 UTF-8 JSON 普通文件（≤1 MiB）。示例表名仅用于说明，不会自动建表。标识符为 1～64 位 ASCII 字母、数字或下划线，不以数字开头；不接受库名前缀、表达式、注释、原始 SQL 或自定义连接参数。不要提交本地参数或把 stdout 重定向到公共日志。

### 读与结构

`query.json` 最小为 `{"table":"demo_items"}`，默认 SELECT *。参数化关联聚合示例：

```json
{
  "table":"demo_items",
  "columns":["demo_items.category_id",{"fn":"COUNT","column":"demo_tags.id","as":"tag_count"}],
  "joins":[{"type":"LEFT","table":"demo_tags","left":"demo_items.id","right":"demo_tags.item_id"}],
  "where":{"demo_items.category_id":[10,20],"demo_items.state":"ready"},
  "groupBy":["demo_items.category_id"],
  "orderBy":[{"column":"demo_items.category_id","direction":"ASC"}],
  "limit":20,"offset":0
}
```

- `where` 各字段 AND；非 null 标量为等值，非空数组为 IN。值通过 mysql2 预处理绑定，条件转字符串比较。超出 JS 安全整数的 ID 请使用十进制字符串。JOIN 需显式选列且输出名不重复，支持 INNER/LEFT；聚合支持 COUNT（含 `*`）、MIN、MAX、SUM、AVG，禁止聚合敏感列。分页请指定稳定排序，offset 0～1000000。
- `DATA_MYSQL_MAX_ROWS` 默认 500（1～5000）。SELECT 默认最多 100 条且不超过配置，显式越界拒绝。SELECT 实际读取 `limit + 1` 行，最多返回 limit 行，`result.truncated=true` 表示存在下一行；恰好满页且无后续行时为 false。结构查询按返回上限裁剪。
- `result.rows` 中 describe 看 Type、Default、Key（PRI）；indexes 看 Key_name、Non_unique=0、Seq_in_index、Column_name；schema 返回 SHOW CREATE TABLE，字符串字面量已遮盖，不可作为恢复脚本。查询权限由当前库最小权限账号控制。

### 写入授权和输入

仅在项目 `.env` 中显式设置 `DATA_ENVIRONMENT=market-admin-test`、`DATA_MYSQL_WRITE=true`、`DATA_MYSQL_WRITE_TARGET=主机:端口/库名`（与解析出的目标逐字一致，不含凭证）、`DATA_MYSQL_WRITE_TABLES=demo_items,demo_tags`（精确白名单）。`DATA_MYSQL_MAX_AFFECTED` 默认 50（1～1000），按整个事务累计，UPDATE 按匹配数含同值更新。只授权专属、无触发器及级联副作用、主键可见的 InnoDB 测试表；写前检查 SHOW GRANTS，保守要求直接全局 SELECT 和 TRIGGER（或全局 ALL PRIVILEGES），因为引用表可能位于其他库。仅角色、局部授权、存在部分撤销或无法读取元数据时拒写；通过后仍检查触发器和级联约束。不要为通过检查给共享实例账号扩大权限，优先使用隔离实例，限制 DML 权限。

`insert.json`：单条用长度 1 的 rows，批量逐条获取主键，不推算连续自增值。

```json
{"table":"demo_items","rows":[{"name":"case-a","state":"new"},{"name":"case-b","state":"new"}],"expected":2}
```

`update.json`：禁止修改主键，批量条件示例：

```json
{"table":"demo_items","where":{"name":["case-a","case-b"]},"values":{"state":"ready"},"expected":2}
```

`delete.json`：仅删除匹配行。建议始终声明 `expected`，允许为 0。

```json
{"table":"demo_items","where":{"name":"case-a","state":"ready"},"expected":1}
```

`batch.json`：1～100 个写步骤，输入规则与单命令一致，全部验证后在同一连接顺序执行。

```json
{"steps":[
  {"op":"insert","table":"demo_items","rows":[{"name":"isolated-example","state":"new"}],"expected":1},
  {"op":"update","table":"demo_items","where":{"name":"isolated-example"},"values":{"state":"ready"},"expected":1},
  {"op":"delete","table":"demo_items","where":{"name":"isolated-example"},"expected":1}
]}
```

`--dry-run` 放在最后，仍校验权限和参数，只返回模板，不连库、不检查表结构或估算命中数。去掉该参数即执行，无交互确认。更新和删除先限量锁行再按主键执行；写后在提交前按主键核验字段或确认缺失。主键需为安全整数或字符串（含复合键），写入列名大小写按 DESCRIBE；数据库自动转换、二进制、JSON 或日期格式差异可能导致保守回滚。`expected` 不符、超限、回读失败或执行异常回滚；回滚不保证自增号连续。

### 框架集成及唯一键特例

按需接入[数据会话与隔离清理](agent-data.md)和[用例只读断言](data-assertions.md)。默认仍要求主键。仅当表无主键时，允许项目维护者显式设置 `DATA_MYSQL_UNIQUE_INDEXES=table_name:index_name`（多个用英文逗号分隔），不增加任何表授权。引擎、权限、锁及回读要求不变。只接受完整列唯一索引，拒绝前缀、表达式和隐藏索引。目标行的每个索引分量必须实际非空且为字符串或安全整数；禁止改动键列。回执 `primaryKey` 此时表示用于精确定位的唯一列，不代表数据库 DDL。`insert` 可带 `identity`，要求单行且原值一致、覆盖全部定位列，缺失回滚。

### 返回与审计

成功退出 0，拒绝或失败退出 2。写结果含 `affectedRows`、`transaction`、`result.steps[].{primaryKey,identifiers,before,after,verified}`，快照是每一步执行时的脱敏结果，不是持久备份。常见密码、令牌、联系方式及二进制字段遮盖，不能识别所有自定义敏感值。审计只记操作 ID、起止时间、命令、表、状态和计数，不落 SQL、参数、结果集或驱动错误正文。索引表达式和注释不输出，结构化对象递归按字段遮盖，JSON 文本、二进制及识别出的编码敏感载荷整体遮盖。

- `DATA_TIMEOUT_MS` 也限制连接、单次 SQL、事务开启、提交和回滚。`DATA_MYSQL_TOTAL_TIMEOUT_MS` 为本次数据库执行总预算（默认 60000，范围 100～600000 毫秒）。超时会断连，未证实已回滚时返回 ROLLBACK_UNKNOWN，不尝试第二次提交。
- 审计通过临时文件原子替换。最终落盘失败时退出 2，保留 `operation_id`、`execution_status`、`transaction`、`affectedRows`，设置 `audit_error=AUDIT_WRITE_FAILED`，尝试写 `.recovery` 旁路证据。即使 status=FAILED，COMMITTED 仍表示写入已经提交。
- **Agent 禁止自动重试** `retryable=false`、`COMMIT_UNKNOWN`、`ROLLBACK_UNKNOWN`、审计失败或记录停在 IN_PROGRESS 的操作。保留 stdout 回执和操作 ID，人工核对目标数据及审计后再决定后续动作。

### 专项实库验收（非日常回归）

仅经授权在项目指定测试环境运行 `node test/mysql-isolated.cjs --isolated`。脚本使用项目连接，独立生成随机表名及进程内专用授权，不修改 .env，不接受自定义表名或 SQL。需要建表及清理权限。每步通过另一连接验证，结束后校验所有权并移除本次表。若中断只按 `.test-workbench/data/audit/*.isolated.jsonl` 中的精确表名和所有权标记核查，禁止通配删除或自动重放。
