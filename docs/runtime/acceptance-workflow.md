# 需求匹配 → 冒烟 → 全量 → 本人确认后结束

新入口 `npm run acceptance -- ...` 不调用影响范围分析、影响报告生成、飞书机器人或状态同步。TAPD 标准库客户端从用户指定的源项目复制到 `tools/vendor/tapd/`；运行不依赖原目录，不复制其凭证或个人配置。旧入口保持兼容。

本流程由当前 Agent 理解输入、审阅需求和用例，不包含额外模型。知识检索、规则、[生成复核](../generation-review.md)、数据准备、动作绑定和预检复用 `agent` 工作流。已有用例缺失时报告缺口，不以关键词临时生成可执行用例；执行后诊断和经验反馈仍需登记。

## 配置

需要 Node.js、Python 3（仅标准库）、已安装并登录的 DWS CLI。沿用项目 `.env` 的 TAPD_ACCESS_TOKEN，或 TAPD_API_USER/TAPD_API_PASSWORD。新增可选配置：

```dotenv
# 名称或短编号搜索所用项目；完整需求链接可直接提供项目
TAPD_WORKSPACE_ID=
DINGTALK_CLI_PROFILE=
# 本人自聊会话，和本人的 openDingTalkId；均从真实结果获取
DINGTALK_CONFIRM_CONVERSATION_ID=
DINGTALK_CONFIRM_OPERATOR_OPEN_ID=
# PYTHON=python
```

本人发卡、本人点击、本人账号接收回调，使用已验证的 A2UI 路径，不要求独立账号。

## 匹配与计划

```powershell
npm run acceptance -- init --query "<需求名称/编号/链接>"
npm run acceptance -- choose --file <flow.json> --story-id <候选ID>
```

使用 init 返回的实际 `flow.json` 路径继续，不在 `output/` 根自行分配目录；参见[产物目录](output-layout.md)。编号/链接和唯一精确名称可自动定位；模糊结果必须明确选择，零匹配或分页不完整不执行。choose 只在需要选择时调用。

通过现有 agent 流程准备两个独立工作流，指向同一个需求、同一份已审阅用例源。冒烟任务选择核心用例，全量任务选择全部用例（含冒烟），二者都需新Run和预检。计划示例：

```json
{
  "case_source":"<已绑定用例源.json>",
  "source_revision":"sha256:<用例源SHA256>",
  "reviewer":"<实际审阅者>",
  "classification":[
    {"case_id":"CORE-001","suite":"smoke","reason":"核心主链路"},
    {"case_id":"EDGE-001","suite":"regression","reason":"边界回归"}
  ],
  "smoke_workflow":"<冒烟workflow.json>",
  "full_workflow":"<全量workflow.json>"
}
```

每条用例必须分类，不凭P0或标题自动判断。需求、源版本、选择集合不符或空冒烟集合都会阻止绑定。

```powershell
npm run acceptance -- bind --file <flow.json> --plan <计划.json>
npm run acceptance -- execute --file <flow.json>
```

冒烟每条PASS才进入全量；跳过、阻塞、错误、缺数据、未执行或零用例都不放行。阶段默认执行完整批次后判断，不是遇首个断言失败立即中断该批。冒烟失败不执行全量；全量失败也暂停。中断状态不自动重播。两阶段均全过返回 finished-passed，报告使用现有输出和钉钉通知，不代表整个需求全部验收。

## 问题文档与确认

失败返回 awaiting-diagnosis。Agent 针对当前阶段所有非PASS用例写诊断：

```json
{
  "reviewer":"<实际审阅者>",
  "run_sha256":"<失败阶段run文件SHA256>",
  "findings":[{
    "case_id":"<失败用例ID>",
    "classification":"product-defect",
    "expected":"<独立需求预期>",
    "actual":"<实际结果>",
    "reason":"<证实原因及待查部分>",
    "evidence":[{"file":"<项目内证据文件>","sha256":"<文件SHA256>"}],
    "bug":{"title":"<标题>","description":"<步骤、预期与实际>","module":"<确认模块>","priority":"<项目有效值>","severity":"<有效值>","current_owner":"<确认负责人>"}
  }]
}
```

分类支持 product-defect、environment、test-data、automation、unverified。仅产品缺陷有bug字段；未完成尝试、导航、就绪、清理问题不能直接提单。模块、负责人及枚举值须实际确认，不能猜测。所有提交字段和证据版本在点击前冻结。

```powershell
npm run acceptance -- review --file <flow.json> --diagnosis <诊断.json>
npm run acceptance -- request-confirmation --file <flow.json> --duration 10m
```

生成 issues.md 和正常排版的 issues.html，含步骤、预期、实际、诊断、截图及拟提交字段。先建立监听并等到ready，再发送文档和通过DWS校验的卡片，避免用户点击时尚未监听。

- 点击“确认并提交”：仅提交文档中的产品缺陷，上传证据、关联本轮需求，卡片返回单号/链接，然后结束。
- 点击“不确认，结束测试”：不写TAPD，直接结束。
- 未点击：保持等待，不默认同意、不继续测试。监听超时可运行 `listen --file <flow.json> --duration 10m` 恢复，不重新创建卡片。

回调核对卡片bizId、本人开放ID、会话、组件、nonce、文档版本和24小时有效期。重复点击不重复提单；内容或证据变化拒绝提交。创建卡片/文档结果未知时保留 sending-confirmation，人工核对，不自动重发。

TAPD通过用户确认标题内的稳定标识查重，不做全项目语义查重或自动合并根因。POST禁用重试，提交未知或进程中断后不自动重建；批量中遇未知停止余下问题。附件/关联失败保留已知单号和失败项。确认、拒绝和提交异常均不自动修复或重测；提交中断需要人工核对。测试结果、提交结果和通知结果分别看待。

本入口没有模拟用户确认的CLI参数。未提供具体需求和逐次确认时，不执行真实业务测试或创建缺陷。
