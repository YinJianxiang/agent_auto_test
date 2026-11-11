# 本地测试产物

统一入口是 `output/index.html`。需求目录固定为 `来源编号_需求短名`；没有明确编号的历史材料保留独立 LOCAL 编号，归属不清时不按标题猜测合并。

每个需求使用以下目录：

- `01-requirement/`：正文、来源、图片和附件。
- `02-analysis/`：工作流、规则、知识审阅、任务配置及代码辅助证据。
- `02-analysis/tool-calls/call-001/`：独立工具按任务、用例、步骤关联的调用、日志、回执与报告；见[统一工具执行](tool-execution.md)。
- `03-cases/v001/`：本版生成输入、用例、绑定；后续版本递增，保留原用例ID。
- `04-runs/YYYYMMDD_HHmmss_001/`：上海时间标识的执行轮次，保存原 Run ID。
- `04-runs/<轮次>/cases/<用例ID>_<短名>/attempt-001/`：每次尝试的步骤日志、结果、执行说明及截图。
- `05-report/index.html`：固定需求报告入口，列出当前已登记状态、异常用例和历次执行。

历史材料的 `history/<原目录名>/` 保留原始上下文及文件内容，不把归档时间当执行时间。工作流、任务、用例、证据的旧ID和哈希保留。原始历史记录缺失逐步时间、截图或操作过程时如实标注，不能补造执行证据。

新工作流运行：

```powershell
npm run agent -- init --url "<需求链接>" --title "<需求短名>" --goal "<授权范围>"
```

使用返回的 `workflow` 路径运行 next/record/preflight/execute。新工作流放在 `02-analysis/workflows/001/workflow.json`，依次递增；每个工作流独立分配需求快照和用例版本，重新生成不覆盖历史。源码配置已就绪时按原规则增加 `--with-code`。显式 `--workflow` 和 `--output` 继续支持，用于隔离自测；业务任务使用上述自动路径。需求读取不指定 `--output` 时自动分配 `01-requirement/v001/document.json` 等版本。

`output/` 是本地产物，包含实际测试数据和证据，忽略提交且不进入发布包。凭证仍使用现有认证配置；`.test-workbench/` 保留本机配置、锁、缓存、经验及兼容索引。历史引用经本地注册表解析至实际迁移后的文件，文件不是旧位置的副本或快捷方式。

迁移维护命令：

```powershell
node tools/output-migrate.js plan
node tools/output-migrate.js refine .test-workbench/local/output-migration/plan.json
node tools/output-migrate.js apply .test-workbench/local/output-migration/plan.json
node tools/output-migrate.js verify .test-workbench/local/output-migration/plan.json
node tools/output-migrate.js reports
node tools/output-migrate.js audit .test-workbench/local/output-migration/plan.json
```

plan记录原路径、目标路径、逐文件大小与SHA256；refine按来源证据归并并分离用例版本；apply在移动前检查原件，移动后检查目标，记录执行日志。重复apply可续传，回退使用 `rollback <plan.json>`，遇到内容变化停止。原始内容不改写以免破坏已有证据哈希；报告展示使用解析后的真实链接。Git检出保留在原内部位置；Windows占用时可能留下空目录。框架自测产物不混入业务需求列表，无法确认的文件列入迁移清单的 unresolved。
