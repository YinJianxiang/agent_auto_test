---
name: batch-creation-testing
description: 识别手动批创、半自动书剧单、一键复用、自动投放、R3 素材起量；分析模板、数量拆分、素材去重与分配、异步结果和媒体核验。
---

# 批创测试

从[批创知识](../../docs/business-knowledge/batch-creation/README.md)确定发起方式与验收终点。[分支方法](references/checks.md)可与[资产](../asset-testing/SKILL.md)、[素材](../material-testing/SKILL.md)组合，也可跳过或补充；无匹配 Skill 也可按需求设计，不为模板增加用例。

按影响选读，不要求每次走完整链路：

- **辨认场景**：从原文识别谁发起、在哪个列表或弹窗、创建还是复用哪层对象。将媒体、业务线、产品版本、动作和明确排除项分开，沿用[统一入口](../../docs/knowledge.md)的场景与不确定项。不要因标题含“自动”跳过人工发起，也不要把素材管控、上架、模板保存当广告创建。跨媒体只对照[差异矩阵](../../docs/business-knowledge/batch-creation/platform-differences.md)匹配行。
- **判断影响**：沿[对象图](../../docs/business-knowledge/batch-creation/business-model.md)找到变更前的输入、变更处和第一个可观察结果。字段变化是否改变候选资格、数量因子、分配范围、历史快照或最终挂载？有差异再延伸下游；对照[历史纠正](../../docs/business-knowledge/batch-creation/evidence-map.md)，源码不能单独定预期。
- **选样本与预期**：按需准备[隔离样本](../test-data/SKILL.md)，参考[静态推演](../../docs/business-knowledge/batch-creation/typical-scenarios.md)选择能区分两种算法的最小反例。提交前冻结各户各书的目标多重集、素材允许/排除集、字段和单位。随机比较约束，不猜顺序；不明的去重键、窗口、短缺策略、历史兼容性单列核实。
- **选终点**：按[黑盒验收](../../docs/business-knowledge/batch-creation/result-verification.md)区分页面、预览、受理、平台结果与媒体生效。预览也可能有副作用；按[工作流](../agent-workflow/SKILL.md)在授权内操作。提交不明先[核账](../../docs/runtime/fixture-crash-recovery.md)，不重放。清理只在授权及实际影响均明确时进行，不能假设删除记录不会联动媒体。
