# Redis 业务映射（离线）

[映射模块](../../tools/data/redis-business.js) 仅使用 Node.js 22/24 自带能力，不访问环境配置、网络、数据库或 JVM。四个 API 都是同步函数。此层不负责权限、环境选择、DB、TTL 或实际读写。调用方必须确认使用的是下述协议；不满足时禁用该映射，不得自动改用原始写入或其他节点。

```js
const { route, businessKey, encodeBusiness, decodeBusiness } = require('./tools/data/redis-business');
const nodes = ['a', 'b', 'c'].map((name, i) => ({ host: `${name}.invalid`, port: 7001 + i }));
const key = businessKey('ABC', ['alpha', '42']); // ABC2c/XX+2wA6
const index = route(key, nodes);                 // 3，对应 nodes[2]
const text = encodeBusiness('text');             // 字节对应的文本含两侧双引号
const restored = decodeBusiness(text);           // text
```

## 已核实路径

本地以 `javap -c -p` 审阅 glory-commons 2.4.2-SNAPSHOT 中的 JedisClient、Key、Ketama2PoolManager、HashAlgorithm、JedisClusterList、Cluster、StringJedisSerializer、JacksonJedisSerializer 及 JsonUtil；业务源 RedisConf 构建默认 JedisClient 并包装连接池。其 select 重定向到 DB0，业务方法的逻辑 DB 参数不参与哈希。普通 set 的键、hset 的键及 field 是 UTF-8 原文；只有值走默认未压缩 Jackson。业务源另有显式 `new Key(false, ...)`、直接读原始 member 等路径，不适用默认键构造或默认值编码。

- `businessKey(prefix, parts)`：默认 `Key(String, String...)`。前缀长度必须为 3 个 UTF-16 单元。空数组直接追加十个 0。非空字符串数组按 `_` 拼接后取 MD5 原始字节，标准 Base64 的下标 `[7,17)` 追加到前缀。`+`、`/` 不转义；`[]` 不等于 `['']`。字段内下划线没有额外转义，不保证不同分段产生不同键。Java 此处依赖默认字符集；中文等非 ASCII 输入仅适用于 JVM 默认 UTF-8 的部署。数字标识请用原始十进制字符串。非哈希键、临时后缀及自定义 Key 不由此接口生成。
- `route(key, nodes)`：输入完整物理键，不提取花括号。对每个精确 `host:port` 的 `-0` 至 `-39` 后缀做 UTF-8 MD5，各取四个无符号 32 位小端值。键的 MD5 首个小端值向上匹配第一个大于等于的点，越界回到最小点；点冲突以后者覆盖。返回传入顺序中从 1 开始的序号。MD5 仅用于兼容分片和命名，不是安全校验。
- 仅支持 1～32 个正常、独立、单端点分簇，端口为整数，标签必须与业务端原始文本完全一致。Java `JedisClusterList` 用竖线分簇，逗号或分号是同一簇的池列表，斜线可以表示地址映射。**扁平节点数组无法证明原始拓扑**；若源配置不明、同簇多池、带别名、非规范端口、IPv6、节点失效重映射或 Redis Cluster，调用方不得使用该路由。不会探测可用性或切换目标。
- `encodeBusiness(value)` 返回 UTF-8 文本而非 Buffer。支持普通 JSON 标量、数组及普通对象。顶层 null 是空字节串，空字符串编码为 `""`；对象的 null 属性略过，数组内 null 保留。非 BMP 字符按 Jackson 的大写代理对转义。整数限 JS 安全范围，非整数编码限绝对值 `[0.001, 1e7)` 的一般双精度值；不还原 Java 数字类型、BigDecimal 标度或原始对象迭代顺序。嵌套超过 64 层、循环、稀疏数组、非普通对象、非法 Unicode 等拒绝。
- `decodeBusiness(text)` 接受上述字符串，空串按空字节值返回 null，其他使用严格 JSON 语义。未命中应由调用方独立判断；禁止把无法解析的原始 member、压缩数据或其他协议猜测为业务值。对象字段顺序、空字段省略和浮点表示可能影响字节比较；做精确成员操作时必须使用原始字节，不以解码再编码替代。不能复原 Java 自定义 POJO、日期或类型信息。

## 逻辑库与过期时间

market-admin、market-api、market-job、market-opt 的 RedisConf 包装了 Jedis、Pipeline 和 Transaction，`select(index)` 实际都执行 `select(0)`。ICacheKey.DB_4、DB_5 等是传给业务 API 的逻辑数字，不表示该路径写在物理 DB4、DB5，也不自动拼入 Key。`JedisClientPlus.msetDifExpires` 先 `groupForKeys`，再以 `Key.toString()` 序列化键并执行 SETEX，过期参数为秒。CLI 的 `ttlMs` 是毫秒，业务秒数需乘 1000；TTL 返回秒，PTTL 返回毫秒。代码注释中的冒号示意不等同默认 Key 的字节表示，应以调用的构造器为准。

## 离线验证

运行 `node --test test/redis-business.test.js`。 [对照用例](../../test/redis-business.test.js) 固定合成输入和预期结果，运行时不重新生成预期。键与字节样例来自本地 Java Key 及 JacksonJedisSerializer；分片参考由 Java HashAlgorithm、ByteBuffer 小端读取和 TreeMap ceilingEntry 独立计算，另以独立摘要计算验证越界回绕。无真实节点、口令或业务值，未连接 Redis。向量确认算法，不证明某套部署的真实拓扑。
