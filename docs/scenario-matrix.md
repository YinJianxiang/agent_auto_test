# 可移植的场景矩阵与用例分层

本能力属于用例生成和静态覆盖检查，不执行业务操作，不自动确认业务规则。

## 三层分工

- 框架：`tools/scenario-matrix.js` 定义与审计组合；规则生成器支持一条规则对应多个场景、页面与流程用例；覆盖检查器输出缺项。
- 项目配置：独立 JSON 定义维度、枚举、组合适用性及所需层级。不在框架代码中写死手动、半自动、出价模式或男女频。
- 知识库：保存带来源、范围和确认状态的业务规则。配置中的组合与标题不能代替规则确认。

## 接入方式

复制 `docs/examples/test-design-profile.json` 到项目目录，按真实需求修改。生成输入的 `metadata.test_design_profile` 指向此文件，路径相对生成输入文件解析。生成结果保存配置快照与 SHA256；移植时携带项目配置及对应规则，通用工具无需修改。不要同时提供 profile 和内联的 `scenario_matrix` / `rule_scenarios`。

也支持在输入 metadata 内联 `scenario_matrix` 和 `rule_scenarios`，用于小型、独立需求。

矩阵包含 `version:1`、`dimensions`、`rows` 和 `inventory_complete`。每个维度为非空且不重复的字符串枚举；每行包含唯一 id、完整 values、status、reason 和 layers。layers 可为 module（页面/模块验证）、flow（完整流程验证），同一组合可要求二者。

所有维度组合都必须给出适用性决定：适用为 applicable，明确排除为 excluded，待确认为 pending，均须说明原因。未列出的组合报告 omitted_combinations，pending 保留缺口，不自动判成排除。超过一万个组合拒绝展开，应缩小需求范围。

适用性矩阵用于梳理支持范围。每个组合需要哪些独立测试，按[等价类与样本选择](generation-review.md)分析共用逻辑和差异分支；单条件边界通过代表组合验证，额外组合说明新增验证价值。矩阵缺项不意味着应把所有筛选边界套到所有组合中。

配置的 rule_scenarios 每项写明 id、title、rule_ids、matrix_row_id、layer，按需要提供 preconditions 和 steps。matrix_row_id 必须关联 applicable 行，layer 必须在该行 layers 中。相同规则可在不同场景重复引用，但单个场景内禁止重复；仍保留原有同模块、同范围与规则确认检查。跨模块主流程需要先梳理对应流程规则，不通过矩阵绕过范围检查。

例如同一条已确认规则 R1 在一个组合内同时需要页面和流程验证：

```json
[
  {"id":"page-check","title":"页面参数验证","rule_ids":["R1"],"matrix_row_id":"mode-a","layer":"module"},
  {"id":"flow-check","title":"完整流程验证","rule_ids":["R1"],"matrix_row_id":"mode-a","layer":"flow"}
]
```

不得仅凭关联相同规则认定两条用例验证相同业务。Agent 需分别填写结构化设计中的输入、步骤、完成条件、独立预期，并审阅规则适用性。未确认规则仍生成无动作测试方向。

## 生成与检查

沿用 `npm run generate-cases -- generate --input <输入.json> --output <输出.json>`。所有生成模式的输出均在 `metadata.requirement_rule_coverage.scenario_matrix` 中显示逐行、逐层关联、遗漏组合和无效关联。business-knowledge-plan 的 business_plan 也保留该审计。

planned 只表示存在已确认规则的设计关联，不表示设计完整、绑定就绪、执行或通过。页面用例不能填补 flow 缺口；被阻塞的方向不能算 planned。出现缺项时输出 gaps-found，保留草稿供补齐，不用静态覆盖阻止保存诊断材料。后续仍执行现有设计、导航、绑定和运行时门禁。

## 生成前审阅

1. 梳理业务分支与组合，登记排除和待确认项。
2. 每个适用组合分别评估页面/模块与真实流程是否需要覆盖。
3. 依据已确认规则评估正常、边界、异常、缺省以及配置切换、清空传播、结果映射；不适用写明原因，不能凭通用检查表编造业务预期。
4. 流程设计列明资源准备顺序、关联约束、实际数据及异步完成条件。
5. 核对逐层缺项后再进入绑定；真实流程结果依靠独立执行证据判断。

未配置矩阵的旧输入继续兼容，报告 not-evaluated，不宣称完成矩阵审阅。后续如需强制执行门禁，应在明确的工作流版本中启用，不能把旧任务静默改成已完成审阅。
