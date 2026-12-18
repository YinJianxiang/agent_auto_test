# 在已有用例中增加只读数据断言

在已有 Playwright 用例的 `actions` 中、业务动作完成后，按需要插入 `assert-data`。它是补充断言，不替代用户流程、原有业务结果核验或正式规则绑定。用例不声明该动作时不加载数据会话，也不会要求 Redis 就绪。既有 `db-query`、fixture 见[兼容边界](database-inventory.md)，不必为了接入数据工具重写页面和 API 动作。

任务与 Run 必须同时指定 `environment_ref: market-admin-test`，双方 `execution_policy.allowed` 均包含 `db-read`，且都未禁止它。只接受项目环境 `market_admin_from_env: true` 且 `database_mode` 为 `read-only` 或 `read-write`，不接受 `PLAYWRIGHT_ENV_FILE` 覆盖。不要为核验增加写权限。使用原有用例审阅、动作绑定、版本锁定与执行入口；dry-run 做结构和权限预检，不派发数据查询。已有任务变更后按框架要求更新用例版本及动作索引，不直接编辑已锁定的 Run。

## MySQL 示例

```yaml
- action: assert-data
  provider: mysql
  operation: query
  secret:
    input:
      table: demo_items
      columns: [state]
      where:
        id: '${FIXTURE:fixtures.sample.rows.0.id}'
      limit: 1
    expect:
      - {path: rowCount, equals: 1}
      - {path: truncated, equals: false}
      - {path: rows.0.state, equals: ready}
```

`query` 仅接受数据工具的结构化 SELECT 输入，不接受原始 SQL、连接参数或写动作。`rowCount` 是当前页数量；要验证唯一命中，同时检查 `truncated: false` 且不跳过开头记录。fixture 名、字段和示例表需按已有用例替换。

## Redis 示例

```yaml
- action: assert-data
  provider: redis
  operation: exists
  secret:
    input: {node: 1, db: 0, key: 'demo:isolated:${FIXTURE:lease}'}
    expect:
      - {path: items.0.value, equals: 1}
- action: assert-data
  provider: redis
  operation: pttl
  secret:
    input: {node: 1, db: 0, key: 'demo:isolated:${FIXTURE:lease}'}
    expect:
      - {path: items.0.value, min: 1, max: 60000}
```

Redis 只开放 `get mget exists type ttl pttl hget hgetall hexists hlen smembers sismember scard lrange llen zrange zscore zcard`。不允许批处理、扫描、脚本、原始透传或任何写操作。参数与 [Redis CLI](redis-cli.md) 一致；跨节点 `mget` 按分组返回，路径索引不是原始键序号，建议单键明确目标。`items.0.value` 是第一项值，JSON 解码后可使用 `items.0.value.state`。缺失键用 `equals: null`，不要把路径不存在当成 null。

## 比较和证据

- `secret.input` 与 `secret.expect` 放在同一个遮盖块中。调用 `operate(provider, operation, input, {purpose:'verify'})`，仅在内存中检查成功回执的 `result`。查询失败、部分成功、预览、结果缺失及任一 Redis 子项失败都不能通过。无 `saveAs`，不把读取结果传给后续动作。
- `expect` 要求 1～50 个全部成立的断言。路径按点分隔，数组索引从 0 开始。MySQL 支持 `rowCount`、`truncated`、`rows.<索引>.<字段>`；Redis 支持 `items.<索引>.value` 和其子路径、`items.<索引>.truncated`。只比较自有属性。`equals` 严格比较标量，`min`、`max` 是含端点的数值范围，可单独使用；不转换字符串数字。脱敏标记不可用作断言值。期望不能引用 ENV 或 RESULT 充当独立预期。
- 步骤输入整块遮盖 `secret`；输出只含类型、服务、操作、检查数、验证结论和合法操作 UUID。失败仅报固定错误码，不展示原始输入、期望、实际值或底层错误。`secret` 不是加密：原始用例仍会保存，勿在用例、标题或业务描述中硬编码凭证及敏感值。
- 离线测试：`node --test test/data-assertions.test.js test/actions.test.js`。测试通过真实动作分发与模拟数据会话完成，不访问实库。
