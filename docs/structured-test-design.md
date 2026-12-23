# 结构化测试方案、动作映射与验证

新正式用例默认使用version=2；必须填写[专项方法和资源依赖](business-test-design.md)。下文version=1示例用于说明已有步骤及绑定格式，旧用例保持兼容，但不代表通过v2专项检查。新草稿不能通过cases design降级为v1。

## 工作流

正式规则生成的用例现在包含 test_design_required 和 test_design。规则确认仅表示业务依据已审阅；默认生成空设计，不猜测账号、定位器、输入、等待条件或数据。没有完整结构化方案时，工作流返回 design 阶段，正式绑定及执行检查拒绝放行。

新工作流顺序是：规则审阅 → 补充测试设计及[生成后复核](generation-review.md#生成后对照原文复核) → 设计就绪 → 真实观察并绑定动作 → 绑定就绪 → 运行时前置通过 → 业务验证。仅用例模式在复核后交付，不绑定。

新需求用例的首次生成质量要求见[生成复核](generation-review.md#首次生成质量)。该复核与结构化设计一起校验，缺失或步骤变化后未重审时保留草稿，不进入绑定。

`cases audit` 的 stages 分别展示 design、binding、runtime；runtime 在静态检查时始终为 not-checked。字段完整不等于语义正确，需要 Agent 审阅真实规则及数据；页面、账号和数据的实际可用性由执行门禁及真实证据确认。

## 生成与审阅

生成输入可通过 metadata.test_designs[case_id] 提供已审阅方案；也可以先生成草稿，再创建设计文件：

```json
{
  "case_source_revision":"sha256:输入用例文件SHA256",
  "cases":[{
    "case_id":"RULE-HEADING",
    "test_design":{
      "version":1,
      "prerequisites":[{"id":"session","description":"授权测试账号已登录目标环境","status":"ready"}],
      "review":{"reviewer":"实际Agent或审阅者","reason":"依据需求与独立样本核对步骤和预期"},
      "steps":[{
        "step_id":"HEADING-01",
        "purpose":"验证目标页面标题内容",
        "requires":["session"],
        "operation":{"target":"目标页面标题","description":"按已验证流程进入页面并核对标题文本","allowed_actions":["goto","expect-url","expect-text"]},
        "input":null,
        "completion":"独立页面身份检查通过，标题已经渲染",
        "rule_ids":["HEADING"],
        "expected":"标题显示Project",
        "verification":"将标题文本与需求明确的Project字面值比较",
        "evidence":["标题截图","文本断言结果"],
        "on_precondition_failure":"stop"
      }]
    }
  }]
}
```

input:null 明确表示没有输入；需要输入时填写明确值、样本标识或已定义数据引用。prerequisites 可为空，但只能用于确实无外部前提的场景。ready 是审阅结论，不自动检查账号能否登录；缺少数据或账号填 missing，保留草稿并继续补齐。独立预期写具体可判定结果，只有“正确/正常/成功”等词会被拒绝；更复杂的模糊语义仍由审阅者判断。

```text
npm run cases -- design --input <generated.json> --plan <design-plan.json> --output <designed.json>
npm run agent -- record --workflow <workflow.json> --stage cases --file <designed.json>
```

设计文件不能覆盖原用例，修改设计、对象、预期或完成条件会改变设计revision；旧绑定不能静默继承。新方案仍需按真实页面观察后绑定。未确认规则保持无动作方向，不为绕过设计门禁编造规则。

## 绑定设计步骤

在 cases bind 的每个entry中填写 step_bindings：

```json
{
  "step_bindings":[{
    "step_id":"HEADING-01",
    "target":"目标页面标题",
    "navigation_indices":[0,1],
    "navigation_assertion_indices":[1],
    "action_indices":[0],
    "assertion_indices":[0],
    "review":{"reviewer":"实际审阅者","reason":"定位器、输入和断言与设计对象及业务意图一致"}
  }]
}
```

action_indices/assertion_indices 从 entry.actions 业务动作中按0计数；navigation_indices/navigation_assertion_indices 指向 entry.navigation.actions。绑定器自动加导航偏移，输出的metadata.step_bindings使用最终冻结动作的全局索引。已有verification.bindings中的规则断言仍必须独立绑定，不由步骤映射替代。

每个设计步骤都需动作和完成/验证断言，每个实际动作恰好属于一个步骤，并保持设计顺序。导航步骤可绑定独立expect-url或页面断言且rule_ids为空；业务步骤覆盖实际规则。规则断言必须出现在声明该规则的步骤中。被测对象名称必须与设计一致；动作类型超出 allowed_actions、额外动作、重复映射、乱序或遗漏均拒绝。已验证导航仍按 navigation-reliability.md 的证据和页面门禁执行。

allowed_actions和target映射只建立结构契约，不能证明任意selector与业务对象在语义上等价。审阅者仍需核对真实DOM、输入和等待条件。不要把待测控件作为唯一页面身份标志。

## 报告

Run的attempt.actual.design_steps保存步骤级状态、独立预期、实际动作和步骤截图引用；Markdown报告按步骤展示。状态包括passed、failed、blocked、not-verified。只有本用例版本及动作revision一致、该步骤所有动作均有成功记录时才显示passed；前置失败停止后续动作，未执行步骤不能变成通过。

业务断言中的结构化差异、失败URL、DOM及截图继续沿用原证据机制。步骤passed不替代整体规则覆盖和证据完整性判定。

## 回归方案

```powershell
node --test test/test-design.test.js test/requirement-understanding.test.js
npm test
```

| 场景 | 预期 |
|---|---|
| 仅有规则，没有详细设计 | 保留草稿，进入design阶段，不能绑定执行 |
| 模糊预期、缺对象/输入/完成条件 | 设计质量检查拒绝 |
| 账号或样本前提missing | 设计未就绪，不宣称可执行 |
| 核心规则无验证步骤 | 设计规则覆盖检查拒绝 |
| 漏绑、重复或乱序步骤动作 | 绑定拒绝 |
| 添加设计未允许的提交动作 | 绑定拒绝 |
| 步骤没有断言，或规则断言映射到另一条步骤 | 绑定拒绝 |
| 导航前缀加入后 | 业务及步骤断言索引按偏移保持一致 |
| 设计对象、预期或步骤修改 | 设计和用例revision变化，重新审阅绑定 |
| 本地浏览器成功场景 | Run及报告逐步骤passed并关联证据 |
| 中途业务断言失败 | 当前步骤failed，后续步骤not-verified |
| 旧动作证据或无执行记录 | 不得报告步骤passed |

客户端验收：在新会话中读取本说明，针对已有明确需求先生成草稿，再补齐结构化方案，观察目标页面并绑定；创建新任务和Run执行，只按任务授权操作。核对设计步骤、实际动作、独立断言与截图逐项一致。合成本地测试不代表DeepSeek自主设计或真实业务测试已验收。
