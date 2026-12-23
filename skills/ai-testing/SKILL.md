---
name: ai-testing
description: AI 问数单轮产品评测，检查理解分支、查询与权限、回答硬断言、Trace 和辅助语义评分。
---

# AI 问数测试

依据[问数矩阵](../../docs/business-knowledge/ai/ask-number.md)确定支持范围。[评测方法](references/checks.md)可与[看板对账](../dashboard-testing/SKILL.md)组合，也可跳过或补充。无匹配 Skill 也可按需求设计，不为模板增加用例。

- **识别风险**：固定问句只换身份、版本或时间，观察是否丢条件、混用统计层级或返回范围外对象。用同义改写区分理解偏差和数值错误。
- **独立基准**：按[测试方法](../../docs/business-knowledge/ai/ai-testing-and-methods.md)冻结同权限、同版本、同时点的明细，独立核对象、数值和单位。不得用回答或生成的 SQL 自证。需[造数](../test-data/SKILL.md)时先确认映射，不明不写。
- **执行与终验**：按[工作流](../agent-workflow/SKILL.md)核身份、次数和预算，遵守[单轮边界](../../docs/business-knowledge/ai/execution.md)，每例新会话只提交一次，不自动追问。比对最终回答和表格，缺基准不硬判；超时按运行标识核账，不重发。
