# 自动管控规则的 SQL 圈选测试

本文用于用户明确要求SQL专项测试或失败后需要定位过滤原因时。默认功能验收按“准备数据 → 配置规则 → 触发 → 核对最终记录”执行，不预先开展以下内部查询检查。

适用于「配置自动执行任务」类需求：按项目创建信息与**窗口累计消耗**筛选后，由定时任务生成暂停、删除等操作。  
实现对应 `TtAutoPauseDeleteRule` / `TtAutoPauseDeleteRuleExecuteServiceImpl`。

**不要**与 DataControl（`ad_control_skill`：多指标、小时、ROI、大盘、`ad_data_control_log`）混用造数口径。  
**表路由、版本→项目表、pline→day 表、LTE/BETWEEN**以专文为准：[配置自动执行任务表路由](auto-pause-delete-routing.md)。本文件只保留通用测法步骤。

具体业务线、投放版本、阈值与动作预期以当前需求为准。本方法不代表某次用例已通过。

## 先画清两段查询

1. 从 Job 入口追到规则执行服务，区分按**单条规则 ID**补偿执行和启用规则扫描。正常正例规则开启，未授权时不扫描全量规则。定向ids不按开关过滤，不能以此验关闭规则的自动扫描行为。
2. 找到**项目候选查询**：按业务线、投放版本和适用实现选择项目源；当前qat215客户端三条业务线的标准智擎使用uni的STD行，其他标准智擎走ubmax。状态、创建时间字段及负责人按[完整路由](auto-pause-delete-routing.md)准备，不再在本方法重复固定映射。
3. 找到**指标查询**：先判 `delivery_version`（全域一律 ROI3 day 表），再按 `pline_form` 路由非全域 day 表。打开 Mapper，核对 `cdate`、`pline_form`、（非 UNI 时）`release_ver`、`agent_user_name`、`project_id`、`consume` 的过滤、分组和 HAVING。确认数据源与延迟。
4. 关联与判定：项目媒体ID ↔ day表 `project_id`。当前引擎LTE取超阈集的反集；BETWEEN取区间集，无day行不命中，包括下界为0的情况。不能仅凭辅助类存在就推断运行调用链已改写判定；完整口径见专文。

若目标业务线无消耗路由（EMPTY_REPO），只插项目表或错误day表无法验证完整Job圈选。调度返回200不能证明业务已执行或已命中，跳过和被捕获的异常也可能正常回调。

## 再选母本、准备样本

先按[接近业务实际的造数流程](../../runtime/business-like-test-data.md)核验账号、母本和必要关联。专项诊断再核验读取端。项目可以是本地模拟记录，业务标识按格式分配并查重，不以负数ID或不存在的账号隔离正常样本。

先在目标环境查**同业务线、同投放版本**的成功项目（必须在该版本对应的项目表），并找到**专文指定的**匹配 day 行，核对媒体项目 ID、账户、创建人（`creator` / `agent_user_name`）、日期和消耗。优先复制有关联的母本；只调隔离键、时间与阈值边界，并保留写前快照与清理键。

禁止：

- 仅凭“标准智擎”就固定选ubmax，或把全域UNI行当作客户端STD行。
- 用错误pline的day表构造 `cltmain` 样本；其非全域消耗是CLIENT_PAY，项目表由独立的项目源决定。
- 把 DataControl 的剧类型/主体/大盘/小时配方套到本功能。

无合适母本时先标记资源未就绪。仅在已授权范围内补齐；用户限定不创建真实媒体项目时不能擅自去媒体创建，也不能改用虚构账号和空壳数据。正常准备只回读写入库确认保存。仅当本次明确授权读取端专项诊断时，再比较读取结果；不把专项步骤反向加为默认触发前置。

## 定向执行并分层验收

1. 创建只针对隔离样本的测试规则，记录快照与启用状态。用 XXL `runTtAutoPauseDeleteRule` 且非线上必须带 `{"ids":"<规则id>"}`；MQ 开启时还须有消费者（`runTtAutoPauseDeleteRuleExec` 或关闭 pull 的 ignore）。详见[表路由 §6](auto-pause-delete-routing.md#6-job--入口能否触发到规则最终执行)。调度成功 ≠ 已圈中。
2. 用规则 ID 查**任务明细**，用媒体项目 ID 或批次查**操作日志（OptLog）**；逐条对照 HIT/MISS。无记录时结合日志区分：规则关闭、未加载、EMPTY_REPO 跳过、候选为空、指标不命中、发送失败、消费未完成。不要用 `ad_data_control_log` 验收本功能。
3. 筛选项全覆盖；真实媒体链路选一个代表性删除（或需求要求的暂停）做端到端。仅验圈选与日志时可用无真实媒体对象的隔离项目，但仍须项目表与 day 表关联正确；媒体「项目不存在」不作为该用例失败判据。
4. 完整异步窗口后落结论；停用规则、按清单清理并复查。实例 ID 与证据只放本地任务目录。

## 代码定位摘要（易错点）

- 非全域：`cltmain`/`cltplay`→`ad_advertiser_client_pay_project_day`；`syhplay`→`ad_advertiser_hm_project_day`。  
- 全域：任意 pline → `ad_advertiser_online_pay_roi3_project_day`（无 `release_ver`）。  

完整对照表与造数顺序见[配置自动执行任务表路由](auto-pause-delete-routing.md)。
