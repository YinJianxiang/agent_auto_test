# 分层业务用例计划

分析及生成阶段从[智投业务知识总索引](../business-knowledge/README.md)定位主题，按[知识架构](../business-knowledge/architecture.md)区分可复用准备要求、本次任务实例及执行证据。主题规则仍需结合当前需求核对，不能把历史PASS或源码实现自动当作预期；此文档入口不新增自动加载或运行依赖。

批创业务的需求分析与用例生成同时参考[批创业务测试知识](../business-knowledge/batch-creation-testing.md)：覆盖页面功能、正常发起创建、媒体实际结果符合配置三部分，并在生成阶段盘点和收集账号、数据、独立预期及媒体验证条件。此要求用于业务测试设计，不改变下述模块/主流程分层，也不修改执行框架。

规则清单的出处审核、前置条件、输入、图片/外链完整性、业务断言准入与实际覆盖，统一按[需求规则与业务验证](requirement-verification.md)执行。下方最小示例只描述设计映射；未提供新契约必需字段时会生成待审核草稿，不能直接计为业务验收。

规则清单生成模式使用 `metadata.rule_scenarios` 明确哪些规则共享一次验证。每个场景填写稳定 `id`、`title` 和 `rule_ids`，可选 `preconditions`、`steps`；不得跨模块分组。未分组规则各自成例，避免按固定条数拼接无关测试点。未知或重复引用会拒绝生成。用例 ID 由场景 ID 派生，调整分组不会把旧序号赋给另一条用例。`business_flow_modules` 中的场景排在模块检查之后；`flow_result_checks` 只记录尚需绑定的最终结果检查，不会被当作已执行断言。

业务用例输入先写模块检查，再写少量跨模块主流程。`business-knowledge-plan`支持在输入的`metadata.business_flow_modules`声明主流程模块名称；生成器会把这些用例放在模块用例之后，并在每例`metadata.case_layer`记录`module`或`flow`。已显式设置`case_layer`的用例以自身设置为准。

可在输入的`metadata.rule_catalog`指定相对输入文件的规则清单JSON，也可通过`--rule-catalog`指定。清单格式为：

```json
{
  "schema_version": 1,
  "scope": "本轮逐项审核的需求规则",
  "complete": false,
  "rules": [
    {
      "id": "R-001",
      "module": "策略",
      "expected": "预算遵守需求上限",
      "evidence_refs": [{ "file": "requirement.md", "line": 20, "quote": "预算上限" }],
      "case_ids": ["CASE-001"]
    }
  ]
}
```

一条模块规则只由`module`用例计为已规划；主流程用例不能替它补覆盖。主流程规则设置`layer: "flow"`，或让`module`命中`business_flow_modules`。缺附件、复用基准等规则使用`blocked_reason`标记待补，不能算已规划。不存在的用例ID记为引用错误。报告保存在`metadata.requirement_rule_coverage`并显示在用例表开头。

`complete: false`表示规则清单仍可能遗漏正文内容，即使清单内没有未覆盖项，也不表示全需求覆盖。每例具体`required_assets`会保留，同时增加通用的动作和断言绑定要求。所有状态都是设计阶段统计，不表示用例已执行或业务已通过。
