# 剩余指标口径核对与确认项

更新：本会话用户已确认R3收入为24小时归因收入、针尖素材使用率示例6/20=30%，并降低边界展示优先级。下文保留历史核对过程，不再要求重复回答。当前依据见[drama-confirmed-rules.md](drama-confirmed-rules.md)，实测见[drama-confirmed-rule-results.md](drama-confirmed-rule-results.md)。

核对日期：2026-10-09。需求：TAPD 1166882899001024836。

## 本次完成的检查

- 重试通过已有requirement-document Harness读取钉钉原文，单文档FAILED（连接被拒绝）。证据：`.test-workbench/requirements/metrics-source-20261009.json`。未将顶层READY_FOR_CODEX误当文档读取成功；业务依据仍为已保存原文。
- 核对当前market-admin的NeedleReportMapper.xml与AdBookNeedleReport.java；检索market-job、market-api、market-opt的Java/XML/SQL/Python源码，未找到两个字段的写入计算来源。
- 只读查询当前测试MySQL的information_schema.COLUMNS，字段注释分别为“负责人创建时针尖素材量”和“r3 收入”。这些说明无法补足去重、归因和24h窗口定义。
- 检查20260928前端源码快照的ProcessTableSection.vue：空值显示`--`，ROI用toFixed(2)，比率放大100后显示两位百分数。快照行为不当作当前部署或业务标准证明。

## 需要业务确认

| 项目 | 已有依据与缺口 | 需要的答案 |
|---|---|---|
| 素材使用率 | 原文定义“被使用素材数/针尖素材量”；当前SQL为AVG(user_create_needle_material_count)/MAX(needle_material_count)，且分子注释为创建素材量。未找到素材ID或去重来源 | 同一剧10份素材，甲使用2份、乙使用另外4份且不重叠，应为60%吗？如是，提供产生已使用素材数的任务/SQL位置，或负责该口径的人提供的说明；不能直接用SUM替换AVG来冒充去重 |
| R3 ROI | 原文要求24h ROI，字段只说明“r3 收入” | r3_total_income是否就是24h归因收入？24h从什么时点开始？如不确定，需要上游任务/SQL位置 |
| 零消耗与精度 | 当前SQL将零分母/空结果转为0并ROUND到2位，前端ROI显示两位；需求无明确边界说明 | 零消耗时应显示0.00还是--？ROI是否按四舍五入保留两位（例如1/6显示0.17）？ |

以上未确认为业务缺陷，也未按当前代码补充“正确预期”。IAA ROI收入归因、真实素材去重和ETL仍不在已通过覆盖内。

## 状态

OPT-020继续部分完成。此前已验证的汇总、IAP ROI与清理结果保留；本次没有改动业务代码，没有造数，也没有重复运行已通过的基准。确认业务口径/数据出处后再补独立预期与边界验证。
