# 字节广告管控（DataControl）

业务归属：智投／管控。平台限定：字节／头条 **DataControl** 广告管控，来源 `D:/Project/ad_control_skill`（2026-10-15 只读整理）。不泛化为腾讯、快手；也不等于批创或账户分类。

与页面「配置自动执行任务」（暂停/删除，`TtAutoPauseDeleteRule`）是**另一套链路**：表路由与造数见[专文](../auto-pause-delete-routing.md)。本目录的造数方法、业务线指标数、`ad_data_control_log` **不适用于**该自动任务。

## 业务与资料入口

| 内容 | 入口 |
|---|---|
| 规则数据准备、命中/不命中、时间和范围过滤、大盘层及清理 | [造数与验收方法](seed-preparation.md) |
| 九条业务线、指标公式来源和状态限制（仅 DataControl） | [业务线与知识查询](business-lines.md) |
| 原项目说明 | [原README](D:/Project/ad_control_skill/README.md) |
| 原知识Skill | [ad-control-knowledge](D:/Project/ad_control_skill/.cursor/skills/ad-control-knowledge/SKILL.md) |
| 原造数Skill | [ad-control-seed-data](D:/Project/ad_control_skill/.cursor/skills/ad-control-seed-data/SKILL.md) |
| 原结果校验Skill | [ad-control-result-validation](D:/Project/ad_control_skill/.cursor/skills/ad-control-result-validation/SKILL.md) |

## 业务链路与验收范围

确认规则上下文及已授权公式→准备规则ID→构造范围和指标均可归因的HIT/MISS样本→触发规则→完整窗口观测匹配管控日志→按写入前保存的清单清理测试数据。

这是对原 DataControl 项目的链路描述，不是本仓库新接入的执行流程；原 Skill 执行器未导入本仓库框架。

DataControl 以`ad_data_control_log`验证规则结果。日志命中不自动证明媒体侧启停、预算等动作已真实生效；若具体需求验收媒体动作，还应准备媒体账号并定义独立最终状态及参数检查。**配置自动执行任务**的验收对象是任务明细与 Opt 日志，见[表路由](../auto-pause-delete-routing.md)。

## 来源状态与缺口

- 原知识Skill说明当前授权白名单为空，业务线正式文件的公式多标为候选待确认。文档中的“正式”是资料路径名称，不等于公式已确认或已授权。
- 本次只计算兼容源文件的SHA256，没有把完整`authorized-scenarios.json`载入模型上下文。当前文件摘要与`catalog/manifest.json`记录不一致，目录已过期；不能用旧目录声明任何场景当前可执行。
- [目录状态证据](source-status.json)保留本次摘要与读取范围。需要具体指标时先恢复来源与目录一致性，再按exact key查询；本次未重建或回写授权。
- 原业务线资料部分表映射为空、公式与写入列可能需复核。例如客户端付费小说小时指标中，公式与“造数字段”存在名称差异线索，不能只复制某列作为执行配方。
- 表映射、公式、时间口径和业务批准需按具体场景核对，不能用历史脚本名或运行报告替代。
