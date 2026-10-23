# 通用场景前提与执行前核验

新正式 UI 绑定使用[导航可靠性契约](../navigation-reliability.md)中的分阶段执行和观察证据。本文的 preflight_action_count 是历史兼容入口；若前缀包含 expect-visible/expect-text 等业务断言，执行器现在会提前到首个此类断言前检查上下文，并等待声明条件稳定成立。旧用例应补充独立页面标志后迁移，不能只靠 URL 短暂匹配证明页面就绪。

业务用例可能存在名称相同、业务模式不同的页面。框架不预设业务线、投放方式或行业字段；由用例声明可观察的场景条件，绑定与执行时逐项核实。

在用例 `metadata.context_requirements` 中声明条件。支持 `route`（实际浏览器路径与 hash）、`text`（可见文本，可指定 CSS selector）、`visible`（CSS 元素可见）、`fixture`（已准备数据中的路径存在或等于指定值）。每项使用稳定 `id`，失败报告以该 ID 指明缺口。父级用例源 `metadata.context_requirements` 可作为整类用例共用条件，单条用例可覆盖。

```json
{
  "metadata": {
    "context_requirements": [
      { "id": "correct-variant", "kind": "route", "expected": "/app#/special/list" },
      { "id": "distinctive-control", "kind": "text", "expected": "特殊筛选" },
      { "id": "prepared-entity", "kind": "fixture", "path": "fixtures.entity.rows.0.id" }
    ],
    "preflight_action_count": 1
  },
  "actions": [
    { "action": "goto", "url": "/app#/special/list" },
    { "action": "click", "selector": "#submit" }
  ]
}
```

`preflight_action_count` 指定前 N 个纯导航或观察动作；非页面用例可设为 0，先核对数据前提再执行。执行器完成这些动作后，先验证全部条件，再运行余下动作。前置动作仅允许 `goto`、`goto-system`、`wait`、`screenshot` 与简单页面断言；不能把提交、API 写入或数据库写入藏在前置阶段。涉及 UI 操作的用例还必须声明页面身份条件。条件不符时报告 `CONTEXT_PRECONDITION_FAILED`，后续动作不执行。

`business-rule-draft` 用例必须声明条件及核验点才能被视为可执行；需求用例生成时会汇总已声明和缺失数量。页面索引绑定还会拒绝与 `route` 条件冲突的候选页面。生成器不会从一句需求文字猜测唯一页面；缺失条件保留为待补，不会静默选择同名入口。

这套机制只验证声明的条件。它不能自动发现所有隐含业务前提，也不能仅凭页面文本证明业务数据或最终结果正确；业务断言仍需独立绑定。
