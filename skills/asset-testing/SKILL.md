---
name: asset-testing
description: 验证账户与组织授权、APP 和小程序资产关联、客户端资产导入及书单剧单上传保存。
---

# 资产与账户测试

按[账户与资产知识](../../docs/business-knowledge/shared/account-assets.md)区分登录、授权、归属和可用性。[导入方法](references/checks.md)可与[批创](../batch-creation-testing/SKILL.md)或[素材推送](../material-testing/SKILL.md)组合，也可跳过或补充；无匹配 Skill 也可按需求设计，不为模板增加用例。

- **防错绑**：以同线有效样本为基准，单独改变组织、渠道或重复键。混合批预列逐行结果，部分成功或回滚规则未明时不硬判。
- **准备**：记录原绑定与业务键，按当前身份和业务线下载模板。按[工作流](../agent-workflow/SKILL.md)核文件、预览与确认对象后上传一次。按需准备[隔离输入](../test-data/SKILL.md)，不伪造最终绑定。
- **终验**：重新查询新增、排除和原绑定，核目标账户实际可用性；若要求媒体就绪，独立核组织和状态。超时先[核对已保存记录](../../docs/runtime/fixture-crash-recovery.md)，不重复导入。仅清理获准的本轮新增项，不改共享账户、凭据或广告。
