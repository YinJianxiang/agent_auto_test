---
name: test-execution-preflight
description: 核验绑定用例的准备证据与任务执行条件，处理预检阻塞或中断。
---

对照 [execution 知识包](../../docs/knowledge.md) 的终验与异常处理提示，核实已审阅步骤、独立预期和停止条件。不得因推荐了工具就触发；任务包和已授权动作优先。

检查预检 `batch_plan` 与 [调度约定](../../docs/runtime/execution-performance.md)：共享身份状态、规则、样本或其他资源必须声明相同资源键或串行，依赖写入 `metadata.execution.depends_on`。未证明资源隔离的写入不得标为 isolated。需要刷新数据、不同页面初态或任何写操作时，不启用跨用例页面复用。中断核对全部 `active_cursors`、未结束尝试和工具回执。

执行前用`agent preflight`检查，不以底层dry-run退出0代表所有用例可执行。EXECUTION_READY时用`agent execute`委托现有执行器；仅执行任务已授权范围。RECONCILIATION_REQUIRED、BUSY_OR_INTERRUPTED或执行失败后先核对Run、未完成写入和清理，保留现场，不自动重放创建动作。

按[准备与完成门禁](../../docs/runtime/workflow-completion.md)记录适用的逐项准备证据，并按[上下文预检](../../docs/runtime/context-preflight.md)核对环境条件。用实际返回的状态决定是否可以执行。
