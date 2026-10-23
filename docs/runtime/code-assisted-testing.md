# 本地代码辅助测试

代码辅助用于定位页面、追踪接口与数据依赖、分析变更影响。Agent依据真实代码审阅候选，需求仍是验收预期的来源，页面绑定仍需实际DOM与截图，媒体产物仍需实际核验。

## 本地配置

将 `docs/examples/code-repositories.example.json` 复制到 `.test-workbench/local/code-repositories.json`，为每个仓库填写实际的本地绝对 `root`、稳定ID、类型及适用系统。路径仅保存在本地配置中；版本库、业务知识、经验库与发布包只包含空路径示例。需要其他本地配置时，使用 `.env` 的 `CODE_ASSIST_CONFIG` 或 `agent init --code-config` 指定 `.test-workbench/` 内的文件。

`kind` 为 frontend/backend/job/shared。`base_ref` 和 `head_ref` 可选，用于比较提交；未提供base_ref时明确表示没有进行提交间变更分析。仓库可以是Git工作树中的子目录。工具只读文件和Git元数据，不切分支、不拉代码、不安装依赖、不运行仓库脚本。

可选 `deployment: {"environment":"test","revision":"<已知部署提交>"}` 仅记录本地声明。工具报告声明与HEAD是否相同，但不会据此认定运行环境部署了该版本；Agent需另查实际构建版本或部署证据。工作树未提交修改也会记录在版本指纹中。

```powershell
npm run code-assist -- status
npm run agent -- init --workflow .test-workbench/my-task/workflow.json --url "<需求链接>" --with-code
```

`--with-code` 开启 code 阶段，冻结本地配置版本；未配置时明确报错。原有工作流保持原阶段顺序，旧任务接入时新建工作流，不改写历史Run或自动重放创建动作。

## 代码阶段

流程为 evidence → knowledge → **code** → scope → rules → cases → bound → task → run → diagnosis → feedback。先读取需求及业务知识、确定系统，再查代码。

1. 按 `agent next` 返回的 `code_query_output` 编写查询，结构见 `docs/examples/code-query.example.json`。systems与本次知识检索系统范围一致；terms填写实际路由、接口、字段或模块标识，不用关键词命中推定业务规则。
2. 执行返回的 `code-assist collect` 命令。输出必须保存在本地 `.test-workbench/` 任务目录。工具记录HEAD、分支、工作树指纹、可选提交差异、候选文件的相对路径/行号/SHA256，以及截断和跳过范围。敏感行和常见凭证文件会跳过；脱敏并非任意秘密的完备识别，原始代码片段保持本地。
3. 实际阅读命中文件及相关调用方。路由要追到页面组件；接口要区分请求定义、代理和服务端入口；数据要核对对象和关联；变更要区分提交差异与当前工作树。需要增加检索时生成新报告，不覆盖已登记报告。
4. 填写review，逐仓库说明已读、不可用或不适用，并审阅四类分析。文字匹配只提供候选位置；源码不完整、扫描截断、缺失仓库及实际部署版本未知均保留限制。

```json
{
  "reviewer": "实际Agent",
  "reason": "实际阅读范围及结论，不把静态候选当成已证实调用链",
  "repository_reviews": [
    {"id":"example-web","decision":"reviewed","reason":"已阅读相关页面、路由及请求定义"},
    {"id":"example-api","decision":"unavailable","reason":"本地仓库不可用，后端链路保留待查"}
  ],
  "findings": [
    {"kind":"navigation","status":"reviewed","evidence_ids":["example-web:1"],"reason":"说明实际路由到页面的关系","affected_rule_ids":["RULE-1"],"proposed_scenarios":["对应页面与规则的具体验证方向"]},
    {"kind":"api-chain","status":"unresolved","evidence_ids":[],"reason":"缺少后端来源，不能确定完整链路","affected_rule_ids":[],"proposed_scenarios":[]},
    {"kind":"data-dependency","status":"not-applicable","evidence_ids":[],"reason":"本条纯展示变更不涉及数据关联","affected_rule_ids":[],"proposed_scenarios":[]},
    {"kind":"change-impact","status":"unresolved","evidence_ids":[],"reason":"未提供基准提交，不声称完成变更分析","affected_rule_ids":[],"proposed_scenarios":[]}
  ],
  "limitations": ["运行环境版本尚未独立核验"]
}
```

以上示例中的ID和结论须替换为真实证据。`reviewed`必须引用本报告存在的候选证据；unresolved允许保留缺口继续需求设计，但不能成为已确认预期或通过结论。每条finding的affected_rule_ids和proposed_scenarios供Agent接续规则、用例设计，并非工具自动确认的覆盖关系。

```powershell
npm run code-assist -- check --file <本地代码报告.json>
npm run agent -- record --workflow <workflow.json> --stage code --file <本地代码报告.json>
```

登记和后续next/preflight/execute会核对配置、HEAD、工作树指纹及引用文件。来源变化时停止继续，重新采集和审阅；配置改变需建立新工作流。执行失败仍按原Run诊断，不能通过刷新代码报告掩盖旧结果。

## 证据边界

配置、代码片段、检索词、提交差异、调用分析和部署版本证据均留在本地任务目录，不调用knowledge build/refresh或experience capture/publish写入知识库。代码报告标记 `content_kind=code-evidence`，经验入口会拒绝其入库。可复用的测试方法经拆分、脱敏及人工审阅后另行形成指导，具体路径和源码证据不随之上传。

旧 `sources scan` 和 `knowledge refresh` 属于历史知识构建入口，不用于本流程；本地代码报告没有自动导入这些入口的步骤。发布构建采用白名单，只携带工具、此说明和空配置示例，不携带本地配置、代码仓库或任务证据。
