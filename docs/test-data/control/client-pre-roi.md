# CLIENTREFRESHPREROI：当日单书剧预估 ROI 离线核验

[独立计算模块](../../../tools/business/client-pre-roi.js) 只接收调用方提供的完整数据，生成只读请求并比对回执。它不查库、不触发任务、不写缓存。仅覆盖客户端付费小说 `cltmain`（99）和付费短剧 `cltplay`（50），不是多日任务 `CLIENTREFRESHPREROIDAYS`。

## 先确认版本与任务范围

- [业务刷新说明](../../business-knowledge/control/bytedance/client-pre-roi-refresh.md) 的提测口径是当日头条 `media='2'`，用 `scope:'toutiao'`。已审阅的 market-admin 当前检出与项目留存的 qat215 源码中，`AdvertiserClientPayChannelDayMapper.getAllBookPreRoiComputationalData`（1071–1080）**只过滤 cdate**，未过滤媒体、账户、业务线、消耗或规则；用 `scope:'checkout'` 复算这一版本。未核实实际部署时同时保留两组结果，不能以文档替代部署证据。配置日期与源表日期按同一天处理，跨午夜需重新核对。
- `ClientPreRoiRefreshSchedule.process`（51–102）一次取全部合格行，不能用工具传入项目、账户、规则或书号来缩小实际刷新范围。只对读取的单个书号复算不代表任务只会更新这本书。提交成功、TraceId、报表实时值和项目日志都不是刷新完成证明；不自动重发。
- 渠道日源表 `ad_advertiser_client_pay_channel_day`。传入同日同书跨项目、跨媒体完整行，不能再叠加项目日表或其他同笔消耗。SQL 按 `placement_mode,os_type,book_id` 聚合，未按 `pline_form` 分组；随后按书以及书+非空系统分组，取组首行的业务线。不同线共用同书号无法稳定归属，模块拒绝推定。只用两线各自归属的真实不同 ID。没有当日行则不写，并非预期值为 0；已有旧缓存不会被显式清除。
- 非线上按 `AdUnsubscribeCostRelationMapper.getNormalRelation/getMaxRelation` 读取 `ad_unsubscribe_cost_relation_new`，全表先选 `max(effective_date) <= 当日` 对应批次（即从不晚于今天的日期中选最大值），再匹配业务线、系统、投放模式。不要先按目标线找最新日期。线上可能走配置缓存。批处理 SQL 未返回 `app_name`，此时无 `pname` 限制，并非只取空包名；同一档若 T、K 不一致，无法确定 `LIMIT 1` 结果，模块拒绝猜测。

## 公式与资格

下述 ROUND 均为两位 HALF_UP。输入金额和档位建议用十进制字符串；模块用 BigInt 定点，最多 18 位小数，不接受科学计数，UV 未知不能用缺列替代。完整字段见 `ROW_COLUMNS` 和 `RELATION_COLUMNS`。

1. 每个投放模式和系统先汇总：`R=ROUND(100×Σ(n_active_unsubscribe_uv+n_sign_failed_uv)/Σn_subscribe_uv)`，`C=ROUND(Σconsume/Σn_recharge_uv)`。SQL 加数任一为 NULL 时该行不参与退订分子；空比率或分母为 0 时结果为 0。
2. 取 `unsubscribe_rate >= R` 的最小档，否则取不大于 R 的最大档。目标成本 T=`target_cost`，常量 K=`computational_const`。`AdUnsubscribeCostRelationServiceImpl.calculatePreRoi`（192–229）跳过无系统、无匹配配置或 C=0 的组，这些组不参与 ROI 分母，但仍参与范围内总消耗。无系统组不单写系统键。没有有效组或有效消耗和不正时仍对已有分组写 0。
3. `贡献=ROUND(T×K×组消耗/C)`；`缓存百分数=ROUND(Σ贡献/Σ有效组消耗)`。同一公式分别算书和系统，不平均各组 ROI。例 T=10、K=100、消耗 60、付费 UV=9：C=6.67，贡献 8995.50，缓存百分数 149.93，管控比值 1.4993。
4. market-job `DataControlService.cacheBookRoiAndConsume`（3122–3155）只在总键百分数为正时设置管控值 `/100`，不再舍入两位。当前检出管控消耗按当日和业务线取渠道日数据；不把 `positive` 当作规则命中，普通条件、消耗、ROI 等还应独立满足。业务说明中 gt/lt 严格、between 含端点。没有配置的组不必然导致整书失去消耗资格。

## 键与只读回执

`ICacheKey.BOOK_ROI_CACHE=BRC`。`DateUtil.YMD` 的常量为 `yyyy-MM-dd`。总键 parts 为 `[plineForm,bookId,date]`；系统键为 `[plineForm,bookId,String(osType),date]`。默认 Key 用 `BRC + Base64(MD5(parts.join('_'))).slice(7,17)`，不是冒号拼接。逻辑 DB_5 在已核实的包装路径下是物理 DB0，Ketama2 只选一个分片。值为 Jackson 数字 Double，TTL 从写入起 86400 秒，不是午夜失效。另见 [Redis 映射](../../runtime/redis-business.md)。

```js
const {calculate, redisRequest, compare} = require('./tools/business/client-pre-roi');
const sample = calculate({date:'2026-12-18', plineForm:'cltmain',bookId:'42',scope:'toutiao',
  rows:[{cdate:'2026-12-18',media:2,pline_form:'cltmain',book_id:'42',placement_mode:'week',os_type:1,
    consume:'60',n_recharge_uv:9,n_subscribe_uv:9,n_active_unsubscribe_uv:0,n_sign_failed_uv:0}],
  relations:[{effective_date:'2026-12-18',pline_form:'cltmain',os_type:1,placement_mode:'week',
    unsubscribe_rate:0,target_cost:10,computational_const:100}]});
const input = redisRequest(sample.entries[0]); // 仅 GET + PTTL；有系统时依次处理后续 entry
// 对应完整回执传给 compare(sample.entries[0], receipt)
```

经授权的调用方可逐个把 `input` 交给 `npm run --silent data -- redis batch --input <相对路径>`。`compare` 优先使用完整回执（含目标摘要）；也可传对应两个项的 `{items}` 或数组，此时调用方负责确保键相符。须同节点、DB0、两次读成功、数字百分数精确相符且 `0 < PTTL <= 86400000` 才返回 `MATCH`。未命中、错误类型、TTL 异常及读失败分开报告；两次读非原子，匹配只证明当前值，不证明本轮异步刷新发生。核验新鲜度还需提交前后证据及时间窗口。不要直接写 Redis 来替代刷新。

离线验证：`node --test test/client-pre-roi.test.js`。
