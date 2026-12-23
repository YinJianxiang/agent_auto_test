---
name: control-testing
description: 智投广告管控的规则筛选、指定触发、自动暂停删除及媒体动作测试；按入口区分字节 DataControl、快手与自动任务。
---

# 管控测试

按[管控知识](../../docs/business-knowledge/control/README.md)辨认对象和入口，可组合、跳过或补充[字节](references/bytedance.md)、[快手](references/kuaishou.md)、[自动暂停删除](references/pause-delete.md)的方法。无匹配 Skill 也可按需求设计，不为模板增加用例。分组或动作目标不明时只列测试方向，不套相邻媒体配方。

- **隔离风险**：区分保存、筛选、调度和动作。固定其他条件，只改变阈值一侧、窗口端点或一个分组键，预列应选和应排除的 ID。手动指定触发不能证明周期调度有效。
- **准备**：配置、筛选及指定规则实际触发可用[隔离模拟输入](../test-data/SKILL.md)，仅保留同类母本必要关联；只在验动作生效时需要对应真实测试对象。按[工作流](../agent-workflow/SKILL.md)经页面保存并重开核值；头条筛选先查[可复用能力](../../docs/runtime/tt-control.md)。无法隔离通知或未授权动作时停止。
- **终验**：按规则、时段、账号和目标对账最终记录，查漏选、多选和重复；整轮无记录不能证明反例通过。动作另按[分层验收](../../docs/business-knowledge/control/testing-method.md)核前后状态。关闭本轮规则并回读，保留日志，仅按授权恢复和清理本轮对象；提交不明先[核对](../../docs/runtime/fixture-crash-recovery.md)，不重放。
