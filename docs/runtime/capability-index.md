# 公共能力索引

新任务、已有需求回归先查看 `agent next` 的 `capability_context`。`node tools/capabilities/index.js search --query 头条管控` 和 `search(string)` 只用名称或媒体与模块线索召回候选（`unavailable` 中的 `candidate`），不从原文推断动作、否定或授权，`preferred` 始终为空。即使查询含“无收件人预警筛选，禁止通知”也一样。无匹配时走原工作流，不遍历所有历史记录。

## 按场景核对覆盖范围

`tt-control`（版本 1）只覆盖头条管控、客户端免费短剧项目日数据、无收件人预警筛选。不发送通知，不改变真实投放，不依赖真实媒体账号或动作回执。入口 `tools/capabilities/tt-control.js`，参数 `--parent <父 Run ID> --plan <本轮授权参数 JSON>`。仍需核验当前环境与身份、原任务与用例版本、同类型母本及新隔离分组、规则和授权计划，详见[头条管控约定](tt-control.md)。

按已审阅的证据分别描述各场景，不跨场景拼接条件。以下为模块 API 的输入示例，证据引用仅为示意，匹配器不替代原文审阅。

```js
require('./tools/capabilities').search({scenarios:[{
  id:'S1', module:'control', media:'bytedance', business_line:['syhplay'],
  objects:['project'], features:['warning_filter','no_recipient'], actions:['filter'],
  excluded_actions:['notify','real_delivery'], basis:'explicit', evidence_refs:['rule:A']
}]});
```

业务线也接受 `client_free_drama` 或 `客户端免费短剧`，筛选动作也接受 `alert_filter`。禁止通知写入 `excluded_actions`，不能作为要求发送的 `actions`。`scenarios` 按输入顺序返回 `scenario_id`、能力 `id`、`fit`、`status`、可拆用步骤 `reusable_steps` 和未覆盖或待补项 `uncovered`：

- `full`：显式范围完整且没有额外要求。只有原有版本、测试与证据校验通过才进入 `preferred`，否则为 `review-required`。
- `partial`：要求筛选，同时还有停止投放 `stop_delivery`、修改预算 `modify_budget`、追加预算 `append_budget`、指定收件人 `specify_recipient`、发送通知 `notify` 等额外要求。仅可参考独立的无收件人筛选步骤，不能据此执行组合动作。
- `not-applicable`：媒体、模块、业务线或对象不适用，或只要求其他动作、明确排除筛选。
- `insufficient`：信息不足，例如业务线为空、`basis` 为 `inferred` 或 `unknown`、无证据引用、未明确排除通知或真实投放。不得把未提到当作已排除。

未进入首选的结果在 `unavailable`。所有结果仅提供建议，不执行、不提供授权，不跳过工作流和各项预检。索引代码变更同样使旧版本验证失效，不自动恢复。

## 源码工作区启用

1. 在项目根目录运行 `node tools/capabilities/index.js scan --run-id <已登记的成功 Run ID>`。按 output v2 注册信息只读定位，核对任务、用例来源、完成状态、最新 live 尝试、证据及清理。常规动作以执行结果与动作摘要对应；旧管控记录则按实际截图摘要、配置和回显、写入回读、正式工具回执、审计顺序、最终对象集合及交叉核验、禁用和清理判断。只输出重复至少两次的操作序列、次数和版本摘要，不复制账号、对象、业务参数、页面地址、凭据或历史脚本。普通序列没有已实现的适配器时仅输出候选，不能启用。
2. 对照实际代码审阅适用范围、页面控件、接口契约、断言、防重复提交、样本隔离和异常清理。审阅通过后使用该次 `scan` 的完整 `code_revision`，不要在未审阅新版本时自动接受最新摘要：

   ```powershell
   node tools/capabilities/index.js verify --run-id <同一Run> --reviewer <审阅代号> --accept sha256:<已审阅代码摘要>
   node tools/capabilities/index.js search --query tt-control
   ```

3. `verify` 在隔离自测环境运行 `test/tt-page.test.js`、`test/tt-data.test.js`、`test/tt-trigger.test.js` 和 `test/tt-control.test.js`。测试失败、跳过、代码/证据在运行中变更均不能新登记。成功后本机 `.test-workbench/local/capabilities/tt-control.json` 保存适用范围、参数、前置、代码与测试摘要、历史证据摘要、操作形状、审阅代号、验证时间、通过数和自测输出摘要。该文件为本机校验状态，不提交、不随包分发。仅具备源码、隔离测试和本地历史证据的工作区能启用；缺少验证材料的发布环境不能自动获得已验证状态。验证仅表示适配器通过本地检查，不等于新版本已完成线上回归。

## 失效与重新启用

执行器使用 `require('./index').requireVerified('tt-control')` 校验；如需严格限定父 Run，可加第二个参数 `parentRunId`。登记过的代码、测试和关联历史证据发生变化、缺失，或完成/清理状态不满足，就拒绝复用。离线摘要不能识别远端页面或接口变动；发现变化应立即 `node tools/capabilities/index.js invalidate --reason page`，可选原因 `page / api / rules / isolation / cleanup / other`。重新审阅、重新核对适用证据并通过 `verify` 后才能恢复。中断或提交不明先核对现场，禁止因重新验证而重放业务动作。

索引自身的隔离验证：`node scripts/self-test.cjs test/capability-index.test.js test/agent-workflow.test.js`。
