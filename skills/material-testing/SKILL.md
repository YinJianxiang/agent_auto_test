---
name: material-testing
description: 素材上传登记、审核、三方素材池、素材排行榜及手动或自动推送的准备与双端核验。
---

# 素材测试

先确定验收终点：文件、主记录、审核、列表或媒体推送。[分段方法](references/checks.md)可与[批创分配](../batch-creation-testing/SKILL.md)组合，也可跳过或补充。无匹配 Skill 也可按需求设计，不为模板增加用例。

- **识别风险**：用重复文件、跨书关联或规格边界区分文件校验与业务过滤。混合批次预列每个素材和目标的预期，避免总数相同掩盖误推。
- **准备**：按[上传方法](../../docs/business-knowledge/methods/material-upload.md)核文件授权与书剧关联。统计用[隔离样本](../test-data/SKILL.md)，不直接改审核或推送结果。按[工作流](../agent-workflow/SKILL.md)复核本轮素材及目标后提交一次。
- **终验**：沿素材 ID 查目标阶段的最终记录。验[推送](../../docs/business-knowledge/shared/material-push.md)时另在目标媒体组织或账户核同一素材，缺证据标待核验。提交不明先[对账](../../docs/runtime/fixture-crash-recovery.md)，不重复上传或推送。仅按授权停止本轮任务、清理输入，不连带删除媒体副本或文件。
