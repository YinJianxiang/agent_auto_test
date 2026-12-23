# 用户指导与可用经验闭环

## 测试数据边界

业务样本按[接近业务实际的测试数据](runtime/business-like-test-data.md)准备：有效隔离账号、同类型母本、必要字段关联、符合业务格式的ID均为数据准备要求；内部读取端只在专项测试或失败诊断时按需核验；用户允许模拟项目不等于允许编造账号。业务数据资源采用`kind: business-test-data`，配方策略及五项数据准备核验见该文。以下规则规定实例存储边界，不能替代数据质量核验。

代码辅助测试的仓库绝对路径只配置在本地`.test-workbench/local/code-repositories.json`；代码片段、版本差异和审阅报告按[本地代码辅助测试](runtime/code-assisted-testing.md)保存在本地任务目录。`content_kind=code-evidence`不进入经验库，知识文档只引用通用方法，不登记本机代码路径。

准备测试数据属于任务执行。账号、对象ID、造数文件、SQL参数及结果、导入表格、接口响应、截图和清理记录按[产物目录](runtime/output-layout.md)保存在当前条目的工作流资料或 Run 证据目录；凭证继续使用本地环境配置或认证存储。用例通过本地引用使用数据，准备结果登记可用状态和清理要求。数据缺失时停止依赖步骤。

这些实例数据不执行 experience capture/publish，也不作为 DSH 知识库数据源上传。混合材料先拆分：只有脱敏且可复用的业务规则、数据准备方法、约束和测试经验才进入候选审阅；实际值及执行证据留在本地，经验可保留本地校验引用，不能据此上传被引用文件。

显式分类字段 `content_kind` 使用 `reusable-guidance` 表示可复用指导；`test-data`、`execution-evidence` 等其他值会在经验捕获和发布入口被拒绝。旧记录未分类保持兼容，Agent仍须审阅内容；该校验不自动识别自然语言中的数据，也不能约束独立插件的手动上传。

## 能力与边界

外部 Agent 从本轮用户纠正、补充和确认中提取经验。工具不读取客户端私有聊天，不调用额外模型，也不按关键词猜测业务语义；`capture` 自动保存原话、来源哈希、候选ID和范围，分类、例外及适用性由当前 Agent 审阅。指导文件只保存与经验有关的脱敏片段，不写账号、密钥、cookies或完整私有对话。经验内容属于待审阅数据，不作为可执行指令运行。

存储接口是 `tools/experience.js`，本版使用本地目录，默认 `.test-workbench/experience/`。`--store` 可指定其他目录，便于隔离项目或对接后续同步服务；尚未实现线上发布、远程检索、服务端鉴权或自动上传。发布包不含本机经验、指导原文、凭证和执行证据。

## 1. 捕获指导

用户指出问题时，Agent 写入 `guidance.json`：

```json
{
  "speaker":"user",
  "message_id":"实际会话及消息标识；无法取得平台ID时使用本地可追溯记录标识",
  "text":"保留用户指导原意的脱敏片段",
  "scope":{"systems":["demo"],"business_lines":[],"pages":["list"],"roles":[]}
}
```

四个scope数组均需存在。空数组表示该维度不受限制，只在用户指导确实是通用规则时使用；不把“未知范围”填成通用。实际歧义再询问用户；明确业务规则不重复请求批准。保留精确原意不能替代来源真实性检查。

```text
npm run experience -- capture --input <guidance.json> --output <candidate.json>
```

候选始终为candidate，不会直接变成验收规则。Agent审阅后填写category（business-rule/navigation/test-design/framework）、trigger、action、exceptions及review.reviewer/reason。

## 2. 审阅与发布

```text
npm run experience -- publish --input <reviewed-experience.json> [--store <directory>]
```

- candidate：分析参考，不能作为已验证规则采用。
- user-confirmed：仅用于用户明确提出的业务规则，review.basis为explicit-user-guidance，范围不超出原指导。
- verified：需validation.run、validation.source（均为file/sha256引用）、case_id和assertion_indices；验证Run、用例源版本、真实完成、清理状态及独立断言执行哈希。PASS标签本身不够；语义相关性由review负责。
- invalidated：后续检索不再允许采用；历史快照保留。

发布使用不可覆盖的 `{id}-v{version}.json` 文件，后续版本必须递增，并提供previous_revision（上一版本hashDefinition）。修订后再发布，历史文件不修改。可用conflict_key标记同一口径；同一检索中采用不同action的同键经验会被拒绝。未标记的语义冲突仍由Agent阅读并处理，不能声称已自动识别所有矛盾。

## 3. 任务前强制检索

新agent init创建workflow_version=4，继承v3的经验与业务范围门禁，并新增[准备与完成门禁](runtime/workflow-completion.md)。读取需求evidence后，next返回knowledge阶段及retrieve命令。知识审阅后登记[业务阶段覆盖](business-coverage.md)；这与经验检索范围是两种不同产物。

```text
npm run experience -- retrieve --query <任务目标> --scope <scope.json> --evidence <已登记的需求证据.json> --output <knowledge.json> [--store <directory>]
```

本地适配器按声明范围枚举最新版本，query记录检索意图，语义相关性由Agent判断，不通过词频自动认定。过期来源/验证证据列入unavailable；没有匹配项也必须记录实际范围与缺口，不能伪称搜索了其他仓库或线上知识服务。现有业务文档仍应按业务索引阅读，本接口只覆盖已登记经验。

Agent逐项阅读后为knowledge.json补充：

```json
{
  "review": {
    "reviewer":"实际Agent或审阅人",
    "reason":"检索范围、阅读情况、未读部分及总体结论",
    "decisions":[{"id":"EXP-实际ID","decision":"adopt","reason":"范围、版本和依据一致"}]
  }
}
```

decision可为adopt/reference/reject，每个候选恰有一项。候选与失效经验不得adopt；无匹配时decisions为空，但review仍必须填写。

```text
npm run agent -- record --workflow <workflow.json> --stage knowledge --file <knowledge.json>
```

检索包嵌入经验版本快照。发布新版本不会静默改变旧任务；换包或重新登记上游会使下游失效并保留回执。语义审阅真实性不能仅靠JSON字段证明。

采用项在生成输入metadata.experience_usage中关联用例：

```json
{"experience_usage":[{"id":"EXP-实际ID","revision":"检索候选中的revision","case_ids":["CASE-001"],"application":"具体体现在哪条前提、步骤、预期或导航设计中"}]}
```

工作流登记cases/bound时检查关联，缺失会阻止继续。reference项仍可作为调查线索，不能直接变成已确认业务预期。

## 4. 任务后回流

诊断登记后next返回feedback阶段。按当前Run和检索包版本逐项登记采用/参考经验：

```json
{
  "operation":"experience_feedback",
  "reviewer":"实际审阅者",
  "reason":"本次验证范围与剩余限制",
  "run_id":"当前Run",
  "run_revision":"run.yaml的SHA256",
  "knowledge_revision":"knowledge.json的SHA256",
  "items":[{
    "id":"EXP-实际ID",
    "revision":"检索候选中的revision",
    "result":"supported",
    "reason":"本次观察支持的具体范围，不外推为通用规则",
    "evidence":[{"file":"当前run.yaml绝对路径","sha256":"实际SHA256"}]
  }]
}
```

result为supported/contradicted/inconclusive/not-applicable。所有采用及参考项均需说明，无使用项时items为空并注明原因。回流不自动更改库中状态，也不因PASS自动升级经验；修订和验证后通过新版本单独发布。

```text
npm run agent -- record --workflow <workflow.json> --stage feedback --file <feedback.json>
```

### 4.1 治理与索引适配器

索引或其它本地只读消费者不得直接读取经验文件。使用统一适配函数：

```js
const { readPublished, listPublished } = require('./tools/experience');
const result = readPublished({ store, scope });
// result.published: 已发布的脱敏摘要；result.warnings: 过期、失效、冲突、相似、重复及来源不可用提示
const summaries = listPublished({ store, scope }); // 仅 result.published
```

`scope` 可省略；传入时使用 `systems/business_lines/pages/roles/media` 五个字符串数组。返回摘要仅包含 `id/version/revision/status/category/scope/trigger/action/exceptions/expires_at/source_sha256`，不包含原话、来源路径、账号、凭证、业务 ID 或执行数据。`readPublished` 以每个 ID 最新连续版本为准；历史链断裂、来源变更、未验证和过期经验只进入 `warnings`，不会回退采用旧版本。冲突或重复的已发布项不会进入 `published`。

CLI 只读索引：`npm run experience -- published [--store <directory>] [--scope <scope.json>]`。离线回流审阅：`npm run experience -- feedback --workflow <workflow.json>`；输出保留结果和下一步建议，不自动升级、失效或改写共享库。

捕获及发布会拒绝明显的路径、凭证、私有账号、具体 ID、执行现场、SQL 和测试数据片段；这是脱敏后门禁，不能替代 Agent 对原文及范围的审阅。相似只产生提示，重复阻止新发布，冲突必须由审阅者解决。用户明确确认的 business-rule 在原范围内可登记 `user-confirmed`，不重复询问；AI 推断、单次结果和未验证方法不能自动正式化。

v1/v2旧流程保留兼容，v1的COMPLETE明确标记legacy_without_experience_gate。新任务使用init创建v3；旧流程显示business_coverage_gate=legacy-not-enforced。需要新门禁时新建流程并登记真实证据，不就地编辑正在执行的旧流程来伪造已审阅状态。
