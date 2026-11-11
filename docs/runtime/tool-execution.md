# 独立工具统一执行与留痕

流程负责阶段和证据要求，知识决定工具选择及验收方法，Agent组织参数；本入口只执行已选择的工具并记录过程，不包含业务判断。工具清单由独立工具包的 `ops-tools/catalog.json` 维护，列表见 `npm run tool -- list`。

清单仅提供名称到命令及说明的映射，不自动选择工具，不触发业务操作。已有工具仍可直接调用；统一入口用于收集执行证据，不要求将业务实现迁入框架。工具产物由Agent按知识使用现有HTTP、SQL或Browser能力核验，不为每个业务环节增加框架模块。

## 调用

先阅读工具对应知识和 [ops-tools操作说明](../../ops-tools/README.md)。将本次调用请求保存到当前需求 `output/` 的准备目录，再执行：

```powershell
npm run tool -- run --input <本次调用请求.json>
```

请求示例：

```json
{
  "tool": "<知识选定的工具名>",
  "context": {
    "requirement_dir": "output/<已有需求目录>",
    "task_id": "<当前任务或工作流ID>",
    "case_id": "<关联用例ID>",
    "step_id": "<准备或执行步骤ID>",
    "run_id": "<已有Run时填写，否则省略>"
  },
  "args": ["<工具支持的参数>", "<本次实际值>"],
  "timeout_ms": 600000
}
```

所有参数逐项传递，不拼接shell；文件参数用绝对路径，当前Python工具的工作目录为 `ops-tools/`。认证继续来自本地环境配置，不写进请求参数。参数含义、副作用、目标环境及产物核验方法由工具说明和对应知识维护，本入口不推断 `--dry-run` 等业务参数的含义。

上下文ID由Agent声明并负责核对，记录标注 `caller-declared`，本入口不据此宣称已完成用例绑定校验。已有正式Run时补充其ID；准备阶段不伪造Run。需求目录必须已存在且位于当前工作区 `output/` 的下一层。

插件使用 `auto_test_command` 的 `command=tool`、`args=["run","--input","<绝对请求路径>"]`；指引入口为 `auto_test_guide topic=tool-execution`。原独立Python命令和直接插件别名保留兼容，但业务任务优先使用此统一入口。

## 记录

自动返回以下新目录及报告路径，禁止自行指定 `--out` 或覆盖历史调用：

```text
output/<需求>/02-analysis/tool-calls/
  index.html
  call-001/
    invocation.json   # 任务/用例/步骤/可选Run、参数、请求摘要、时间、状态、退出码、证据摘要
    events.jsonl      # 开始、超时/取消、结束
    stdout.log
    stderr.log
    receipt.json      # 工具实际产出的回执；没有产出时不补造
    index.html
```

每次调用独立分配目录。已注册需求的报告增加工具调用入口；后续报告重建也保留入口。工具调用不参与用例PASS统计。原始工具回执属于本地业务证据，不发布至知识库。

## 状态与验证

- `SUCCEEDED`：进程退出0；业务验证始终为 `NOT_VERIFIED`，由Agent按知识及用例要求另行核验产物、登记资源和证据。
- `FAILED` / `START_FAILED`：非零退出或无法启动，保留实际退出码及已有证据。
- `TIMED_OUT` / `CANCELLED`：停止所启动进程及其进程树，保存已有回执和日志，不自动重试；先核对远端副作用再决定下一步。
- `IN_PROGRESS`：正在执行；宿主被强制关闭时也可能停在此状态。先核对进程和远端记录，不把它当成可安全重跑。

可用 `npm run tool -- inspect --input <invocation.json>` 读取状态；未完成记录会提示需核对，不自动修改历史记录或宣称远端回滚。终端Ctrl+C及插件取消会尽量完成收尾；宿主被强杀时无法保证写入结束事件。

日志按本机环境变量中的凭证值及常见凭证字段脱敏。认证不通过命令参数传递；实际业务ID、表单和工具原始回执仅保存在本地。
