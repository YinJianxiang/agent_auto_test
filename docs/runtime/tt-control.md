# 头条管控筛选能力

仅用于已审阅的客户端免费短剧项目日数据、建议动作和建议值的筛选回归。当前版本只接受明确不依赖媒体账号、无需动作回执、无接收人的筛选验收。不是一般造数策略。真实账户、真实投放、消息发送、调价、关停、删除、跨媒体及定时调度不在范围内。前提不成立时停止，不回退历史脚本。

1. 按[能力索引](capability-index.md)核对当前版本与审阅证据。先走原工作流和 `npm run market:session`。使用项目当前测试服务配置；测试库、后台与 Job 要对应同一测试环境。首次使用新任务仍须完成授权与业务设计审阅。
2. 从注册的条目分析区保存本轮全新 JSON 计划，包含 `mode: filter-only-no-media-account`、`source_revision`、`pages`（用例 ID 映射到 entry、dimensions、business、time、reset）、`filters`（筛选用例 ID 列表）、`clearAfterSave`（需先保存再编辑清空的 ID 列表）、`expected: {cases,rounds,projects,rows}` 和审阅说明。输入来自版本锁定的 `metadata.rounds`，每轮提供 `case_id,round,selected,metric,op,threshold,inputs,expected,excluded`，别名必须完整分区。`inputs` 用 `alias,final_action,pred_hi`，可加 `yesterday,consume`。默认消耗为 1；不同于此口径时显式指定。仅支持此数据契约，不根据标题推定验收结果。
3. `node tools/capabilities/tt-control.js --parent <父Run> --plan <计划>` 离线核验。正式执行另加 `--execute`，一次性认领计划、建立新的 regression Run。默认先执行页面断言，再串行共用已核验的页面和隔离书。禁止复制计划绕过提交不明状态。按标准回归收尾检查清理与报告，再按[投递约定](dingtalk-cli.md)完成回执。
4. 页面检查和实际新建表单均有截图。仅确认预警、单书、CE 前缀，提交和重开后核验。无媒体模式使用不可关联到实际账户的本轮新分组键、模拟项目和无接收人标记，检查账户、用户、真实项目、历史命中和同书当日/昨日隔离。输入用数据会话预演、写入、回读，按本轮主键及归属条件清理；触发按指定规则单次提交。正例齐全后至少四秒再核验，结束复查所有规则状态、输入残留、漏选、多选、重复、跨规则与通知。不能据此验证真实媒体动作。
5. 现场证据：每个尝试的 `chain.jsonl`、截图及提交意图，Run 内 `tt-data` 清单和审计、`final-check.json`、`execution-timing.json`，条目分析区工具调用和 `tt-trigger` 意图。提交不明或未清理先核对这些证据，不自动补交。页面和 API 漂移先 `invalidate`，只更新差异模块，重新审阅、隔离验证再启用。
