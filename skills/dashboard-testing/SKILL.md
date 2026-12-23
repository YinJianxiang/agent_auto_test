---
name: dashboard-testing
description: 智投数据看板、过程管理报表、消耗排名、日与小时指标、筛选权限及导出对账。
---

# 看板测试

从[看板知识](../../docs/business-knowledge/dashboards/README.md)确认报表、角色和统计粒度。[对账方法](references/checks.md)可与[问数](../ai-testing/SKILL.md)或[起量](../batch-creation-testing/SKILL.md)组合，也可跳过或补充；无匹配 Skill 也可按需求设计，不为模板增加用例。

- **定位偏差**：区分筛选漏项、重复聚合与展示舍入。按风险选权限范围外对象、跨日相邻小时、缺段或分页截点。涉及[日与小时](../../docs/business-knowledge/dashboards/hourly-coverage-testing.md)时分别建立基准，不用日报替代分时证据。
- **准备**：固定时区、版本、去重键和单位，从独立明细预列应显示与排除的 ID、合计和顺序。按需准备[隔离数据](../test-data/SKILL.md)，不自行触发上游刷新，受控输入不能证明采集正确。
- **终验**：按[工作流](../agent-workflow/SKILL.md)核切换筛选后的结果，对照跨页明细、汇总和实际导出文件，不能只看首页或请求成功。还原本轮列偏好，仅按授权清理隔离输入并回读。
