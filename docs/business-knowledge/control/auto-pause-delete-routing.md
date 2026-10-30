# 配置自动执行任务（暂停/删除）：表路由与造数口径

默认按黑盒执行：准备数据、页面配规则、触发、核对最终记录中的目标项目。造数质量见[业务数据准备](../../runtime/business-like-test-data.md)；下列内部路由供准备数据和失败诊断参考，不作为默认验收项。

造数直接写环境指定的测试数据库，在写入库核对项目及消耗保存成功即可。测试步骤不增加ADB写入、同步等待或读取端回读；下文源码路由描述不构成这些前置要求。保留有效账号、必要关联和隔离检查，任务与动作记录由Job正常产生，不直接写入伪造结果。专项内部诊断需用户明确要求。

核对日期：2026-10-27；适用源码分支：`qat215`。已核对项目源、消耗源、实际执行服务、Mapper及两个Job入口。固定提交、源码快照和逐项审阅记录保存在本地核对报告。本文不声称所有环境都已部署该版本；旧版案例不作为当前选表依据。

本模块代码辅助须读取qat215的实际工作副本，不能用master工作树加一个分支名声明代替；本地路径保存在任务代码配置中。此约束只用于本模块的来源选择，不修改其他模块的代码来源或共用知识。

页面入口常称「配置自动执行任务」；实现类为自动暂停/删除规则，**不是** `ad_control_skill` / DataControl 那套多指标管控。

DataControl 的范围过滤、小时、ROI、单书剧大盘、scenario key、`ad_data_control_log` 见[字节造数方法](bytedance/seed-preparation.md)，**不要**用来构造本功能 HIT。

## 1. 本功能实际筛什么

| 维度 | 字段/含义 |
|---|---|
| 规则开关 | `status`：1 开启，2 关闭；全量启用规则扫描只取1，定向 `ids` 补偿执行不据此过滤 |
| 业务线 | `pline_form` |
| 投放版本 | `delivery_version`：竞价 1 / 标准智擎 2 / 全域 3 |
| 动作 | 1 删除 / 2 暂停（只影响最终动作，不改变消耗/项目表路由） |
| 项目创建天数 | `project_ctime_start`～`end`（0=当天，忽略时分） |
| 负责人 | `channel_users`；空/`-1`/不限=扫范围内全部创建人（竞价禁止不限） |
| 指标 | 仅窗口累计消耗：`consumeDays` + LTE 或 BETWEEN |

验收看 **任务明细（如 `TtAutoDeleteJob`）与操作日志（如 `AdvertiserOptLog`）**，不要用 `ad_data_control_log`。

## 2. 执行顺序（两表分工）

`processRule` 内：

1. 解析指标、创建窗口和负责人；负责人不限时先从对应项目表枚举创建人。`resolveConsumeRepo(version, pline)` 决定消耗源；EMPTY_REPO 会停止后续逐创建人扫描和动作生成。
2. 按创建人 `scanByCreator`：
   - **先**查消耗 day 表 → `consumeHitIds`；
   - **再**查项目表（`queryByVersion`）→ 候选；
   - 再按 LTE/BETWEEN 与命中集求交。

| 表角色 | 用途 |
|---|---|
| 项目表（ubmax / uni / 竞价） | 有哪些项目可管：业务线、状态、创建时间、`creator` |
| 消耗 day 表 | 窗口累计消耗是否达标：`pline_form`、`release_ver`（非 UNI）、`cdate`、`agent_user_name`、`project_id` |

项目源和消耗源独立选择，不能用一张表代替另一张。上述“先day后项目”只描述 `scanByCreator`，不表示此前没有查询项目表枚举创建人。

## 3. 按版本、业务线和实现版本确定项目候选表

`qat215` 的 `TtAutoPauseDeleteRuleProjectSource.resolve(version, pline)` 同时使用版本与业务线。客户端三条业务线的标准智擎读uni表中的STD行，其他标准智擎使用ubmax。正常准备仍直接写环境配置的测试数据库、只回读写入库；此处不要求增加运行实例、ADB或同步校验。

| delivery_version / 项目源 | 项目表 | 状态条件 | 创建时间字段 |
|---|---|---|---|
| 2 / `cltmain`、`cltplay`、`syhplay` / STD_UNI_PROJECT | `ad_tt_uni_project` | `project_mode='STD'` 且 `sync_status='30'` | **`media_create_time`** |
| 2 / 其他业务线 / STD_UBMAX_PROJECT | `ad_tt_ubmax_project` | `project_status='30'` | `ctime` |
| 3 全域 UNI | `ad_tt_uni_project` | `project_mode='UNI'` 且 `sync_status='30'` | `media_create_time` |
| 1 竞价 BIDDING | `ad_tt_project` | `sync_status IN ('30','31','35')` | `ctime` |

负责人：项目表按 **`creator`** 过滤；消耗 SQL 按 day 表 **`agent_user_name`**。两层姓名须一致。

项目候选查询和“不限负责人”的创建人枚举使用同一项目源、模式、状态及创建时间口径。uni中的 `ctime` 满足条件而 `media_create_time` 不满足，仍不能作为该分支正例。`opt_source` 也按项目源选UNI或UBMAX来源，不能从来源名称中的“删除”二字判定实际动作。

## 4. 再定消耗 day 表（先版本、后业务线）

### 4.1 全域 UNI（任意 pline）

一律：`ad_advertiser_online_pay_roi3_project_day`（`listRoi3ConsumeProjectId`）。  
**无 `release_ver` 列**；按 `pline_form`、`cdate`、`agent_user_name`、`project_id`、消耗聚合与 HAVING。

### 4.2 非全域（STD / 竞价）

`release_ver` = 规则的 `delivery_version`（竞价 1 / 标准智擎 2），写入消耗 SQL。

| pline_form | 消耗源 | 消耗 day 表 |
|---|---|---|
| **`cltmain`（付费小说）、`cltplay`（付费短剧）** | CLIENT_PAY | **`ad_advertiser_client_pay_project_day`**（同表，用 `pline_form` 区分） |
| `syhplay`（免费短剧） | FREE_HM | `ad_advertiser_hm_project_day` |
| `xmtplay`、`cpsdy` | PAY | `ad_advertiser_online_pay_project_day` |
| `cpsvideomf`、`cpsdyfree` | FREE | `ad_advertiser_online_free_project_day` |
| `cpsshort`、`cpsfree` | PAY_BOOK | `ad_advertiser_online_pay_book_project_day` |
| 其他未列编码 | NONE | 无路由（EMPTY_REPO）→ 整条规则跳过 |

标准智擎不是所有业务线共用一张消耗表；项目表按第3节的项目源区分，消耗表按上表分流。

### 4.3 问答口径

**问：`cltmain` + 标准智擎，暂停/删除规则读哪张消耗表？**  
**答：`ad_advertiser_client_pay_project_day`。**  
与 `cltplay` 共用 CLIENT_PAY；SQL 带 `pline_form=cltmain` 且 `release_ver=2`。项目候选按第3节区分 STD_UNI_PROJECT 与 STD_UBMAX_PROJECT，不能仅凭版本2认定是 ubmax。

- 必须用 `ad_advertiser_client_pay_project_day`（`pline_form=cltmain`）为本功能造 HIT。  
- DataControl / `ad_control_skill` 里付费小说的公式表**不**回答本问题。

## 5. 消耗判定语义

| 运算符 | SQL 侧 | 命中含义 |
|---|---|---|
| LTE | HAVING 得到「超过阈值」集合 | **不在**超阈集内即命中（含无 day 行 / 0 / 低于阈值） |
| BETWEEN | HAVING 得到「落在 [min,max]」集合，含两端 | **在**集合内即命中；即使下界为0，无day行仍不命中；有day且聚合为0可以命中 |

`consumeDays=N` → `cdate` 为含当天共 N 天。不要套用 DataControl 单书剧大盘的严格 `>` / `<`。  
当前核对提交中的 `TtAutoPauseDeleteRuleMetricMatcher` 虽有零包含区间改写方法，但实际引擎没有调用；不能仅凭该辅助类存在就认定BETWEEN无day行可命中。这是当前实现说明，需求对零消耗的预期须单独保留，不以实现代替需求。

## 6. 模块造数入口

母本选择、样本构造、回读及清理见[模块配方](../../test-data/control/auto-pause-delete.md)。本文维护业务字段、路由和实现行为，配方引用这些口径。action=2对应暂停opt_type=2，action=1对应删除opt_type=16；平台记录与真实媒体执行分开判定。

## 7. Job / 入口能否触发到「规则最终执行」

管理端 CRUD 是 `/adminNew/api/3270`～`3272`，**不会**跑圈选。真正执行靠调度：

| 入口 | Handler / 组件 | 作用 |
|---|---|---|
| XXL：`runTtAutoPauseDeleteRule` | `TtAutoPauseDeleteRuleSchedule` | 拉规则并执行或入 MQ |
| XXL：`runTtAutoPauseDeleteRuleExec` | `TtAutoPauseDeleteRuleExecSchedule` | 从 Redis MQ **拉 1 条**消费 |
| 进程内：`TtAutoPauseDeleteRuleExecPullSchedule` | `@Scheduled` 约 3s | 并行消费；Nacos 默认 `schedule.tt-auto-pause-delete-rule-exec-pull.ignore:true`（**默认不跑**） |

### 7.1 生产者 `runTtAutoPauseDeleteRule`

- 调度参数 JSON：`{"ids":"1,2,3"}` → `executeByIds`（**按 id 加载，不校验 status 是否开启**）。
- 无 `ids`：仅线上 `execute()` 扫全部 **status=1**；**非线上无 ids 会直接 return**（防误跑全量）。
- `tt.autoPauseDelete.mq.enabled`（默认 true）：开启则只 **dispatch 入队**后返回；关闭则同步 `doExecute`。
- 入队前会跳过：指标无效、创建人为空、单规则异常。**EMPTY_REPO 在入队阶段不拦**，仍可能入队，消费时再跳过。

因此：测试环境定向执行带 `ids`；XXL返回200不能证明已进入业务、成功入队或处理到目标项目。`BaseSchedule`在摘量或同任务运行时可跳过，捕获异常后也可能正常返回。默认验收仍直接看最终记录，失败后经授权才诊断内部状态。

### 7.2 消费者必须同时可用

MQ 开启时，最终 `processRule`（含消耗路由、写 Job/Opt）在 **消费端**。仅触发生产者、而：

- `runTtAutoPauseDeleteRuleExec` 未配/未跑，且  
- pull 调度仍 `ignore=true`  

则消息可能积压，无法据生产者回执推定已生成最终记录。使用环境已提供且已授权的消费入口；不为测试自行切换全局MQ、摘量开关或清空共享队列。

消费者不读取 `ids`、`testTag` 或 `attempt` 参数来定向选择消息。一次调用只取共享队列一条；固定触发若干次不能证明处理了本规则。按约定时限和有限调用次数轮询最终目标记录，不把次数当作成功依据。

### 7.3 消费后仍可能「空跑」

`processMqMessage` → `processRule`：指标无效、消耗 EMPTY_REPO（未支持的 pline）、项目候选为空、消耗不命中、命中缓存等都会导致无动作。  
`cltmain` 有 CLIENT_PAY 路由，不会因「无消耗表」跳过；空跑时查候选/消耗/缓存。

### 7.4 测试触发检查清单

1. 规则id正确，正常正例经UI开启；定向ids会加载关闭规则，因此不能用定向执行验证“关闭后不自动扫描”。  
2. 非线上参数含 `{"ids":"<id>"}`。  
3. MQ 开：生产者 + 消费者都触发；或 MQ 关：一次同步跑完。  
4. 在约定窗口内直接核对任务/Opt最终记录中的目标项目。无预期记录则报告未达到预期，需要分析原因时再查业务日志和内部链路。  
5. 业务线与版本路由、项目表/day 表按上文准备。

### 7.5 任务数量、状态与暂停重复执行

当前实现按 `(rule, creator)` 拆分消息，并按创建人写任务行；一个规则不能一概预期只产生一条任务。单创建人的隔离正例可预期一条；“每规则每日一条”如为需求口径，应作为需求与实现差异核对，不能从代码推定需求已改变。

引擎先设置暂停项目去重缓存，再写opt并发送动作消息，最后写展示任务。暂停按项目ID去重，默认7天，并非按规则ID去重；删除不走该暂停缓存。展示任务的 `read_status=30` 是发送完成后的赋值，不证明媒体动作成功。失败后应分别看最终任务和目标opt；不能因没有任务行就认定opt一定未写入。此段仅供授权诊断，不增加默认测试前置。

## 8. 需求口径与代码行为分开

保存接口校验非空名称、业务线、版本、非负创建天数、前后顺序、1至7天指标、非负金额及合法运算符。所核对服务未对名称50字、创建天数30或金额上限做相应上限校验；这些需求/UI限制不能标记为服务端已实现。

保存时会校验指标数组全部元素，执行时仅取第一条满足解析条件的指标。不能将数组可保存推导为支持多指标AND。负责人不限的实现会枚举范围内创建人，但测试执行范围仍服从需求及用户确认；不能因实现可扫描全部而扩展到其他人的真实项目。

通用页面/媒体动作分层见[管控测试方法](testing-method.md)；DataControl 造数见[字节造数方法](bytedance/seed-preparation.md)。
