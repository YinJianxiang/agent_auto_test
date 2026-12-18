# Redis 操作 CLI

测试框架按需使用[数据会话](agent-data.md)和[只读断言](data-assertions.md)。头条单书剧[预估 ROI](../test-data/control/client-pre-roi.md)使用 auto + business 读取，并对所有分片核对类型。不得把期望写到被测键。

在项目根目录安装项目依赖，Node.js 22/24。仅使用本项目 `.env`，无需业务仓库、Java、Redis 命令行或服务插件。连接和证据规则见 [统一入口](data-cli.md)。

```sh
npm run --silent data -- health redis
npm run --silent data -- redis get --input get.json
npm run --silent data -- redis set --input set.json --dry-run
npm run --silent data -- redis batch --input batch.json --dry-run
```

`--input` 是项目内相对路径的 UTF-8 JSON 文件（最大 1 MiB）。命令统一为 `redis <下表动作> --input <文件>`。尾部可加 `--dry-run`：只解析、授权、计算路由，返回 PREVIEW，不连库、不读取目标值。去掉即执行，无交互确认。不要提交参数、凭证、 stdout 或审计。

## 授权与地址

- 只读取项目的 REDIS_SERVERS 和 REDIS_PASS（含 # 请加引号），兼容 REDIS_NODES 和 REDIS_PASSWORD。多个端点按顺序用 `|` 或英文逗号分隔。可选 REDIS_USERNAME、REDIS_TLS。基础操作 `node` 是 1 起的整数，`db` 是物理库号，默认 0；连接后显式 SELECT 非零库，失败不降级。只读可 `node:"all"`，每节点独立结果。
- `node:"auto"` 仅适用已核实的单端点竖线分簇布局，物理 DB0。须确保部署标签与业务端逐字一致；逗号、多池、映射、失效重映射均不能作为自动写入依据。详见 [业务路由和编码](redis-business.md)。字符串 key 已是物理键，不再次拼接。默认业务键可传 `{"prefix":"ABC","parts":["alpha","42"]}`，仅 auto。业务逻辑 DB_4/DB_5 不要填入 db。业务前缀不是环境隔离证明，切勿给共享业务命名空间开放写权限。
- 写入默认关闭。项目 `.env` 必须同时明确指定 `DATA_ENVIRONMENT=market-admin-test`、`DATA_REDIS_WRITE=true`、`DATA_REDIS_WRITE_NODES=1,2`、`DATA_REDIS_WRITE_DBS=0`、`DATA_REDIS_WRITE_PREFIXES=demo:isolated:`。后三项均为英文逗号分隔的精确白名单，前缀按物理键字面 startsWith 匹配。更换节点或次序时须重新核对权限。示例仅用于专属测试空间。禁止空键、模式匹配删除、任意命令、Lua、KEYS、清库，以及同一批中将同一键写入不同节点。
- `DATA_REDIS_MAX_OPS` 默认 50（1～500），按展开后的节点和键计费；`DATA_REDIS_MAX_ITEMS` 默认 200（1～2000），限制单页和可完整快照的集合容量。较大 Hash/Set 拒绝整集合读取，使用 HGET 等定点读取。列表、有序集合用有界区间。写前 String 最多 64 KiB，原值快照 JSON 最多 1 MiB。`DATA_TIMEOUT_MS` 限制单次连接/命令，`DATA_REDIS_TOTAL_TIMEOUT_MS` 默认 60000（100～600000ms），限制整个批次数据库操作。禁止驱动自动重连和自动重放。

## 命令与参数

下表每项均为独立 JSON；除 ping、scan 和 mget 外都需要 `node,key`。键和 field 最多 512 字节。命令名小写，NX、XX 大写。

| 动作 | 输入示例或同组共用示例 |
|---|---|
| ping | `{"node":"all","db":0}` |
| get / exists / type / ttl / pttl | `{"node":1,"key":"demo:isolated:a"}` |
| mget | `{"node":"auto","keys":["demo:isolated:a","demo:isolated:b"]}` |
| set | `{"node":1,"key":"demo:isolated:a","value":{"n":1},"codec":"json","mode":"NX","ttlMs":60000}` |
| update（SET XX） | `{"node":1,"key":"demo:isolated:a","value":2,"keepTTL":true}` |
| delete / del / persist | `{"node":1,"key":"demo:isolated:a"}` |
| expire | `{"node":1,"key":"demo:isolated:a","ttlMs":30000}` |
| scan | `{"node":1,"prefix":"demo:isolated:","cursor":"0","skip":0,"limit":20}` |
| hset | `{"node":1,"key":"demo:isolated:h","field":"item","value":"ok","ttlMs":60000}` |
| hget / hdel / hexists | `{"node":1,"key":"demo:isolated:h","field":"item"}` |
| hgetall | `{"node":1,"key":"demo:isolated:h","offset":0,"limit":10}` |
| hlen | `{"node":1,"key":"demo:isolated:h"}` |
| sadd / srem / sismember | `{"node":1,"key":"demo:isolated:s","member":"one"}` |
| smembers | `{"node":1,"key":"demo:isolated:s","offset":0,"limit":10}` |
| scard | `{"node":1,"key":"demo:isolated:s"}` |
| lpush / rpush | `{"node":1,"key":"demo:isolated:l","value":"one"}` |
| lrange | `{"node":1,"key":"demo:isolated:l","offset":0,"limit":10}` |
| llen | `{"node":1,"key":"demo:isolated:l"}` |
| lrem | `{"node":1,"key":"demo:isolated:l","value":"one","count":1}` |
| zadd | `{"node":1,"key":"demo:isolated:z","member":"one","score":2.5}` |
| zrem / zscore | `{"node":1,"key":"demo:isolated:z","member":"one"}` |
| zrange | `{"node":1,"key":"demo:isolated:z","offset":0,"limit":20}` |
| zcard | `{"node":1,"key":"demo:isolated:z"}` |

`get.json` 业务示例（仅合成输入）：

```json
{"node":"auto","db":0,"key":{"prefix":"ABC","parts":["alpha","42"]},"codec":"business"}
```

`set.json` 示例：

```json
{"node":1,"db":0,"key":"demo:isolated:a","value":"example","mode":"NX","ttlMs":60000}
```

`batch.json` 示例，每步完整声明目标：

```json
{"steps":[
  {"op":"set","node":1,"key":"demo:isolated:a","mode":"NX","value":"a","ttlMs":60000},
  {"op":"hset","node":2,"key":"demo:isolated:h","field":"count","value":1,"createOnly":true,"ttlMs":60000},
  {"op":"get","node":1,"key":"demo:isolated:a"}
]}
```

- `codec` 默认 raw（字符串或数值转文本，读回字符串），json 为普通 JSON，business 为已核实的 Jackson 子集。仅 value/member 走编码，field 原文。不要用 JSON number 传超出安全精度的标识符。对象形式业务键写值必须显式指定 business。自动 MGET 按节点分组，`positions` 为原数组从 0 开始的索引。未命中 GET 返回 null；TTL/PTTL 的 -1 表示无失效时间，-2 表示不存在。TTL 秒，PTTL 毫秒。
- SET 不指定 mode 为普通覆盖（拒绝覆盖非字符串）；NX 只创建，XX 只更新，条件不满足返回 `applied:false`。默认清除旧 TTL；`keepTTL:true` 与 `ttlMs` 互斥，用剩余 PTTL 扣除耗时兼容旧版 Redis，存在网络时差。HSET、SADD、LPUSH、RPUSH、ZADD 可用 `createOnly:true` 要求原键不存在，支持同一 EXEC 中设置 `ttlMs`，省略则保留原有过期语义。EXPIRE 使用正整数毫秒，PERSIST 移除过期。LREM 默认 1，负数从尾部移除，0 移除该值所有匹配项。
- SCAN 仅允许非空字面前缀，按返回的 `next.cursor` 和 `next.skip` 在同一节点继续，直至 `truncated:false`。COUNT 是提示，超额页重放当前游标再跳过已返回部分；并发变化时 Redis 不提供快照，遍历需去重，永远不能从扫描结果自动批删。HGETALL/SMEMBERS 在容量内排序再分页，ZRANGE 返回 member/score，score 按原文返回。

## 结果、快照和失败处理

临时测试键须在授权的独占命名空间内分配随机标识；用 `node:"all"` 只读核实无冲突后，指定目标节点，字符串使用 NX、其他集合按支持情况指定 `createOnly:true`，同时设置短 `ttlMs`。恢复时逐项核实实际创建成功、原节点和本轮归属，先读 TYPE、PTTL 和必要内容；只对确证独占且仍有权删除的键精确清理，再跨节点复查。既有业务键、归属不明的键不删；业务生成的 TTL 缓存记录预计过期时间，到期后复查。详见[恢复分流](fixture-crash-recovery.md)。

退出 0 成功，2 表示拒绝、失败或部分成功。`result.items` 逐项返回节点、库、结果及状态，审计 `items` 不含值，`objects` 仅含键摘要、动作、节点和库。CLI 遮盖常见敏感字段及结构化内容，不保证识别任意业务值。写前 WATCH 加有界原值、类型、PTTL、采样时间及节点快照；`execute(plan,audit,factory,saveBefore)` 可在提交前把精确键及 DUMP Buffer 交给受信任的内部回调，默认不持久化，CLI 仅返回快照元数据。不是备份恢复系统。

每个写项独立 WATCH/MULTI/EXEC 并回读，**批次不原子，不回滚已成功步骤**。先验证全批授权，写失败停止后续步骤，读失败可继续。`PARTIAL` 需逐项检查，`SKIPPED` 未执行；EXEC 后验证失败可能已生效，EXEC 子命令失败可能部分生效。`WRITE_UNKNOWN`、`retryable:false`、审计异常或 IN_PROGRESS 残留均禁止 Agent 自动重放，先核验目标节点和操作 ID。

源码仓库离线回归 `node --test test/data-redis.test.js test/redis-business.test.js`。仅经授权在测试环境执行 `node test/redis-isolated.cjs --isolated`：随机私有前缀、创建前逐节点检查、短 TTL、独立连接回读与精确清理。脚本不接受自定义连接或业务键，不随默认测试运行。
