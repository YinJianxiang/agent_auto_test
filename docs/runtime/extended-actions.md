# 扩展 Action：数据库、API 与 Mock

框架在 Playwright 页面 Action 之外，支持数据库查询、受控数据库写入、HTTP API 请求和前端网络 Mock。数据库 SQL 动作为旧任务兼容契约，不是数据 CLI 的透传接口。新数据核验优先用 [assert-data](data-assertions.md)，造数使用 [Run fixture](data-fixtures.md) 或 [Agent 数据会话](agent-data.md)。未授权时不得借旧动作绕过写入保护。

## 权限规则

| Action | 所需能力 | 说明 |
|---|---|---|
| `db-query` | `db-read` | 只允许只读 SQL |
| `api-request` GET/HEAD/OPTIONS | 无额外写权限 | 只读 HTTP 请求 |
| `api-request` POST/PUT/PATCH/DELETE | `api-write` | 可能改变服务端状态 |
| `mock-response` | `frontend-mock` | 修改当前浏览器页面看到的网络响应 |
| `db-write` / `db-execute` / `database-write` / `sql-execute` | `direct-db-write` | 仅在 `database_mode: read-write` 下执行受控单条 DML |

TestTask 示例：

```yaml
execution_policy:
  default: read-only
  allowed:
    - db-read
    - direct-db-write
    - api-write
    - frontend-mock
  forbidden:
    - production-publish
```

## 数据库配置

推荐只在环境文件中引用环境变量，不保存密码：

```json
{
  "baseURL": "http://127.0.0.1:3000",
  "database_mode": "read-write",
  "database": {
    "driver": "mysql",
    "hostFromEnv": "TEST_DB_HOST",
    "portFromEnv": "TEST_DB_PORT",
    "userFromEnv": "TEST_DB_USER",
    "passwordFromEnv": "TEST_DB_PASSWORD",
    "databaseFromEnv": "TEST_DB_NAME",
    "queryTimeout": 30000
  }
}
```

连接只从本项目 `.env` 按[数据 CLI 配置](data-cli.md#连接配置)选择。旧环境的 `*FromEnv` 引用必须与解析结果一致；host、port、database 是目标约束，不能改库。若使用 `TEST_DATABASE_URL`，仅在项目 `.env` 填写，不在环境对象设置 `url`、`urlFromEnv`；不再从进程 `DATABASE_URL` 取连接。

根目录 `test-workbench.yaml` 的 `defaults.database_mode` 会作为默认数据库模式；环境文件可以用 `database_mode` 覆盖。当前支持 `read-write`、`read-only` 和 `disabled`。`read-write` 只表示环境允许写入，仍需 TestTask 授权 `direct-db-write`。

数据库账号应使用专用非生产账号，并只授予测试所需的最小 DML 权限。建议不要授予 DDL、授权管理或跨库权限，形成环境模式、Task 能力、SQL 检查和数据库账号权限四层保护。

## `db-query`

```yaml
- action: db-query
  sql: SELECT account, classify_labels FROM ad_tt_auto_delivery_account WHERE account = ?
  params:
    - "123456"
  expect:
    rowCount: 1
    firstRow:
      account: "123456"
    containsRow:
      classify_labels: "重点账户"
  saveAs: accountResult
```

支持的断言：

- `rowCount`
- `minRows`
- `maxRows`
- `firstRow`：第一行包含指定字段和值
- `containsRow`：至少有一行包含指定字段和值
- `scalar`：第一行第一个字段等于指定值

允许 `SELECT`、`SHOW`、`DESCRIBE`、`DESC`、安全的 `EXPLAIN` 和只读 `WITH ... SELECT`。写语句、多语句、可执行注释、`INTO OUTFILE`、事务和锁操作都会被拒绝。

## `db-write`

```yaml
- action: db-write
  sql: UPDATE ad_tt_auto_delivery_account SET classify_labels = ? WHERE account = ?
  params:
    - "重点账户"
    - "123456"
  expect:
    affectedRows: 1
  saveAs: updateResult
```

仅兼容可转为结构化请求的单表 `INSERT INTO … (列) VALUES (?,…)`、`UPDATE … SET 列=? WHERE 列=?`、`DELETE FROM … WHERE 列=?`；多条件用 `AND` 连接等式。参数按顺序绑定，不能使用 `REPLACE`、SQL 表达式或字面量拼接。写入须符合[结构化写入限制](data-cli.md)，包括项目 `.env` 的精确目标、表白名单及可唯一核验的行身份。原 SQL 不透传给驱动。结果断言：

- `affectedRows`
- `minAffectedRows`
- `maxAffectedRows`
- `insertId`

写入约束：

- 只允许单条语句，不允许 DDL、事务控制或可执行注释。
- `UPDATE`、`DELETE` 默认必须包含 `WHERE`。
- 禁止用 `allowFullTable` 或宽泛谓词绕过本轮隔离、清理共享数据；只能操作可证实属于本轮的记录。
- 环境必须是 `database_mode: read-write`，TestTask 必须允许 `direct-db-write`。
- `db-execute`、`database-write`、`sql-execute` 是旧兼容别名，不为新用例增加 SQL 写动作。精确的 `expect.affectedRows` 参与事务行数校验；范围断言不能代替事务内的精确预期。
## `api-request`

```yaml
- action: api-request
  method: POST
  url: /api/orders
  headers:
    Authorization: Bearer ${ENV:TEST_API_TOKEN}
  json:
    account: "123456"
  expect:
    status: 201
    json:
      success: true
    headers:
      content-type: application/json
  saveAs: createdOrder
```

支持：

- `method`、`url`、`headers`、`params`、`timeout`
- `json`、`data`/`body`、`form`、`multipart`
- `expect.status`：数字或数字数组
- `expect.bodyIncludes`
- `expect.json`：部分对象匹配
- `expect.headers`
- `allowFailureStatus: true`：没有显式状态断言时允许非 2xx
- `saveAs`：保存响应供后续 Action 使用

API 请求使用当前 actor 的 Playwright BrowserContext，因此会复用该 actor 的 Cookie。

## `mock-response`

Mock 必须在发起请求的 `goto` 或 `click` 之前注册：

```yaml
- action: mock-response
  url: "**/api/profile"
  method: GET
  status: 200
  json:
    name: Mock User
    level: 5
  times: 1

- action: goto
  url: /profile

- action: expect-text
  selector: body
  text: Mock User
```

支持 `url`/`pattern`、`method`、`status`、`headers`、`json`、`body`、`delayMs` 和 `times`。

## 环境变量和结果引用

Action 字段支持：

```yaml
Authorization: Bearer ${ENV:TEST_API_TOKEN}
url: /api/orders/${RESULT:createdOrder.json.id}
params:
  account: ${RESULT:accountResult.rows.0.account}
```

- `${ENV:NAME}`：读取环境变量；不存在时立即失败。
- `${RESULT:name.path}`：读取之前通过 `saveAs` 保存的结果。

保存的完整 API 响应和数据库行只存在于本次 Case 的内存中。Run 结果只记录状态码、行数等摘要，避免把响应凭据和数据库内容写入证据文件。


# 完整记录结果断言（2026-09-24新增）

`expect-table-records` 在一个明确定位的普通HTML表上按业务主键核对非空完整结果，允许行排序变化，但拒绝缺行、多行、重复主键、缺列和值错误。

```json
{
  "action": "expect-table-records",
  "selector": "#material-results",
  "keyColumns": ["素材 ID"],
  "records": [{"素材 ID":"M01", "消耗":10, "ROI":0.2, "IAA 测出":"否"}]
}
```

预期记录必须来自独立规则和已知数据。该动作读取当前DOM，不自动等待业务查询完成；调用前应确认对应请求和渲染完成。合并单元格、虚拟滚动、跨页数据、百分比/单位转换需专门适配。局部列可比对，但各预期记录必须包含相同字段，主键不可为空。空结果应单独使用空态断言。

本地验证示例与限制见 [七条用例核对](../archive/assessments/seven-case-assertion-audit.md)。

下载结果可用 `expect-file-records` 逐主键核对真实工作簿内容，复用表格记录断言，不能只凭文件存在或行数相同判通过：

```json
{
  "action": "expect-file-records",
  "fileFrom": "downloadResult",
  "keyColumns": ["剧目ID"],
  "records": [{"剧目ID":"41000000561", "过审素材数":2}]
}
```

`fileFrom` 对应前面下载动作的 `saveAs`。工作簿第一行为列名，默认读取首个工作表，也可通过 `sheet` 指定。预期行数、主键集合和指定字段均独立核对；顺序不同可以匹配，错主键或错数值会失败。该动作需要 `file-read` 能力。

多标签页面的隐藏输入框可能与当前页面同名。日历动作 `set-date-range` 的 `selector.start_css` 和 `selector.end_css` 可显式指定活动输入框，例如 `input[placeholder="开始日期"]:visible`；未指定时保留按placeholder定位的原行为。calendar模式仍通过真实日历点击提交，不移除readonly属性。
