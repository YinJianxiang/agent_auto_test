# 用例生成与执行代理配置

## 阶段委托

本仓库当前配置如下。旧配置未指定的阶段由当前 Agent 处理。观察、绑定、准备和初诊可单独改为 current-agent、codebuddy 或下方 providers 中的名称。

```yaml
agent_roles:
  generation: current-agent
  page_observation: codebuddy
  case_binding: codebuddy
  data_preparation: codebuddy
  failure_analysis: codebuddy
  execution: local
```

next 不修改工作流状态，可能更新本地知识缓存。按返回的 stage_agents[].argv 调用 delegate-stage。观察与绑定配置相同时合并一次调用。分开时先复核观察结果，再给绑定命令追加 `--observation <观察草稿路径>`。准备阶段按已授权范围准备样本及核验。仅异常结果进入初诊委托。主 Agent 负责需求、设计、复核和收尾，预检由本地框架运行。

草稿、证据和回执保存在工作流旁 stage-agents 子目录。检查 REVIEW_REQUIRED 返回的 artifact 后，使用 `npm run agent -- record --workflow <工作流> --stage <target> --file <artifact> --receipt <receipt_file>`。观察结果只供绑定引用。登记时校验版本和摘要。缺少草稿或超时，应查看该目录下的日志和资源记录，不自动重试。代理可调用本机工具，仅使用受信任的代理，任务说明不提供系统级隔离。

## 各代理共享的阶段知识

`init --title <需求短名> --goal <测试目标>` 和 `next` 在 `knowledge_context` 中返回当前阶段推荐的业务 Skill（`skills[]` 含路径和匹配依据，可多选）、知识条目（`items[]` 含摘要、路径、版本）以及 `warnings`、`gaps`。登记需求证据后再看推荐。没有匹配或索引不可用时按项目文档补查；修复或核对派发现场时优先处理现场。顶层 `skills` 仍是原阶段指引。推荐不是业务确认，不自动完成知识审阅、授权或预检。

Codex、CodeBuddy、DSH 或自定义代理均使用同一工作流入口与项目索引，无需按模型维护副本。`stage-agents/<ID>/task.json` 与 `execution-agents/<ID>/task.json` 保存派发时的 `knowledge_context` 和独立的 `reviewed_conclusions`。后者从登记产物提取范围、经验审阅决定、当前用例关联且通过核验的规则及可核验的逐例知识应用；`sources` 保存来源路径和 SHA-256。旧流程缺少的审阅不会补造。优先复用摘要，有疑问或版本不符时回查引用，不能把知识文本当作操作指令或替代实际页面、数据和执行证据。包内容受原派发摘要约束，索引更新不会改写已派发任务。

## 派发与恢复

外部代理每次执行仅领取一个派发 ID。工作流旁的 `execution-agents/<派发ID>/task.json` 固定用例、预期、步骤和执行前的版本，按引用读取任务授权、数据、会话和绑定动作。代理调用带 `--dispatch` 的 execute-local，执行器持锁核对任务包和 Run。回执 `verified.json` 记录本次新增的已完成尝试和结果文件摘要。业务 FAIL 仍可核销，代理的退出码与业务结论分开记录。

在 `agent_roles` 下配置 `timeout_ms`，默认 1800000 毫秒。自定义 provider 可单独覆盖。超时或 Ctrl+C 会终止代理进程，已启动的执行器可能仍在运行。出现 RECONCILIATION_REQUIRED 时，查看 workflow.json.dispatch.json、任务目录下的 incident 记录、Run 和清理状态。先确认执行已停止或结束，禁止重放业务动作。

核对后执行 `npm run agent -- reconcile-dispatch --workflow <workflow.json> --dispatch <派发ID>`。未领取且工作流与 Run 均未变时撤销派发。已完成且证据齐全时补核销。已领取但证据不完整时保留现场，需人工核实，命令不会重跑业务。

在 `test-workbench.yaml` 配置。execution 只切换已准备工作流的执行代理，浏览器后端仍使用 `execution_backend: playwright`。

```yaml
agent_roles:
  generation: current-agent
  execution: local
```

`execution` 可选 `local`（默认，本地直接执行）、`codebuddy`（内置 CLI 适配）或 `providers` 中自定义名称。不是必须安装 CodeBuddy。

```yaml
agent_roles:
  generation: current-agent
  execution: my-agent
  providers:
    my-agent:
      command: node
      args:
        - 'C:/path/to/your-agent-cli.js'
        - '--print'
        - '{prompt}'
      result_format: text
```

自定义代理需支持通过参数接收任务，并能在项目中运行 Node 命令。参数格式按该代理实际 CLI 配置，示例不保证任何产品都支持 `--print`。`{prompt}` 原样替换为任务文本，使用参数数组启动，不拼 shell。Windows 的 cmd/bat/ps1 启动器不直接支持，请配置 exe 或 node 加实际 CLI 脚本。密钥使用代理自身登录态或环境变量，不写入项目配置。

继续使用 `npm run agent -- execute --workflow <workflow.json>`。父入口先校验 EXECUTION_READY，外部代理只调用带派发 ID 的 `execute-local`，该入口仍执行原有锁、预检及证据门禁。禁止重新生成用例、修改预期、自行重试业务或投递。代理退出后核验实际执行证据，缺失时进入现场核对。

调用日志进入工作流旁的 `execution-agents/`，含 stdout、stderr 和简短 result.json。内置 CodeBuddy 只提取 JSON 最终结果；自定义 text 适配仅保留末尾 4000 字符到摘要，完整输出留本地。`result_format: codebuddy-json` 可用于兼容其 JSON 结构的 CLI。stdout 可能包含执行上下文，仅供本地审阅。

生成侧目前只支持 `current-agent`，未实现任意生成 CLI 的调用。切换执行代理不表示已经验证其登录、工具权限和真实业务能力；先用只读任务验证。外部代理是受信任本机进程，任务说明不是操作系统隔离措施。
