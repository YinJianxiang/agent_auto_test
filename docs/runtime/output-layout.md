# 本地测试产物（output v2）

从 `output/index.html` 查看本地任务与报告。根目录不生成 `index.json`。不要遍历根目录的直接子目录来推断需求，也不要根据标题自行拼接路径。CLI 调用方保存并复用返回的实际路径；程序通过产物存储接口定位条目和区域。

## 分类与定位

| `category` | 一级目录 | 示例或用途 |
|---|---|---|
| `requirement` | `01-需求测试/` | 按月归类，如 `output/01-需求测试/2026-12/1028621_需求名称/` |
| `special` | `02-专项测试/` | 如 `AI问数评测/`、`慢接口专项治理/` |
| `data` | `03-测试数据/` | 独立造数及数据验证任务 |
| `analysis` | `04-需求分析/` | 独立需求分析任务 |
| `archive` | `99-历史归档/` | 历史材料，不能确认归属时不按相似标题合并 |

一个条目的根层只有 `manifest.json` 和四个业务目录。`analysis` **区域**是需求文档下的工作流资料，不是第五个目录；只有独立分析任务才选择 `analysis` **分类**。

| 区域 | 相对条目根的路径 | 内容 |
|---|---|---|
| `docs` | `01-需求文档/` | 需求快照 `v001/document.json`、来源、图片和附件 |
| `analysis` | `01-需求文档/工作流资料/` | 工作流 `workflows/001/workflow.json`、规则、知识与源码审阅、任务和[独立工具调用](tool-execution.md) `tool-calls/call-001/` |
| `cases` | `02-测试用例/` | `v001/` 等版本的生成输入、用例与绑定；保留原用例 ID |
| `runs` | `03-执行记录/` | 上海时间轮次 `YYYYMMDD_HHmmss_001/`，保留原 Run ID；轮次内 `cases/<用例ID>_<短名>/attempt-001/` 保存步骤、结果、执行说明及截图 |
| `reports` | `04-测试报告/` | 固定入口 `index.html`，列出已登记状态、异常用例和历次执行 |

```js
// 在项目根目录的脚本中加载；key 等来自当前任务，不使用显示短名推断身份。
const store = require('./tools/output-store');
const item = store.requirement({ key, title, url, category, createdAt, aliases });
const callDir = store.area(item, 'analysis', 'tool-calls');
const report = store.area(item, 'reports', 'index.html');
```

`store.area(itemOrDir, area, ...segments)` 的首个参数可用条目或条目目录，区域名取上表的英文值。已有条目应沿用原标识及别名，不能把短编号当作跨来源唯一键。

需求月份以条目创建时间的上海年月为准，跨月继续已有任务时不重新分配条目。路径中的短名可能被清理、截短或追加重名序号，不能从目录名反推完整 ID。`store.requirement` 可以创建条目，不用于只读探查；已知条目目录时直接使用 `store.area`，后续路径段不传绝对路径或 `..`。

需求准备数据归入当前条目，独立造数才用 `category: 'data'`。在工作流资料下为每次准备单独分配证据目录（如 `store.area(item, 'analysis', 'test-data', batchId)`，`batchId` 为本轮唯一的安全目录名）。已有 Run fixture 保持随轮次保存；不要把某一次的实例或凭证复制进模块配方。

## 新任务

```powershell
npm run agent -- init --url "<需求链接>" --title "<需求短名>" --goal "<授权范围>"
```

源码配置已就绪时按工作流要求增加 `--with-code`。用返回的 `workflow` 路径继续 next、record、preflight、execute。快照、工作流和用例版本递增，重新生成不覆盖历史。业务任务使用自动路径；显式 `--workflow` 或 `--output` 可用于隔离自测。

`output/` 含业务数据与证据，不提交、不随包分发。`.test-workbench/` 保存本机配置、锁、缓存、内部状态与迁移材料。不要把备份移入业务目录，或把具体账号、凭证、原始证据写入可复用知识。

## TAPD 目录补名

首次读取 TAPD 主文档时，若完整需求编号匹配且目录为系统生成的“未命名需求”，读取器在写入附件前用原文标题补名。自动补名只处理空目录或只有一个尚未登记产物的工作流。已有正式标题、同名目标、锁文件和历史证据会阻止自动改名。自动分配目录与工作流指定的 `--output` 均适用。

后续使用读取器返回的新路径。项目的 `store.resolve` 可解析改名前的引用，外部文件管理器和聊天中的旧绝对路径不会自动跳转。已有历史产物须单独预演、核对并获授权后处理。

## 旧产物迁移

迁移不是新任务的前置步骤。先停止并发写入，检查空间和文件占用。仅生成计划时运行以下一条命令（`dry-run` 为 `plan` 的别名）：

```powershell
node tools/output-migrate.js plan
# 或：node tools/output-migrate.js dry-run
```

计划默认位于 `.test-workbench/local/output-v2/<id>/plan.json`。核对计划给出的来源、目标、分类、冲突和待判定项。将下例的 `<id>` 换为本次返回的标识，或直接使用本次实际计划路径。后续步骤始终使用同一份计划，不要重建计划来代替核对现场。

```powershell
$plan = '.test-workbench/local/output-v2/<id>/plan.json'
node tools/output-migrate.js backup $plan  # 可选：提前备份
node tools/output-migrate.js apply $plan   # 经授权再执行；自动备份并校验
node tools/output-migrate.js verify $plan
node tools/output-migrate.js audit $plan
node tools/output-migrate.js reports       # 需要重建报告时执行，不传计划
```

逐步确认回执；校验失败、文件变化或中断时停止，先核对计划、备份与实际文件，不盲目重复应用。仅在确认需要恢复且已核实受影响范围时，单独运行 `node tools/output-migrate.js rollback $plan`。保留原始证据、标识和摘要，不把迁移时间当作执行时间，不补造缺失的步骤、截图或结论。重建报告不等于重新执行业务验证。

### 核验与恢复

- 预演只写本机计划目录。`tree.json` 记录普通文件大小、时间及 SHA-256，链接只记录目标而不遍历；`registry.before` 保存旧注册表。`unresolved.json` 列出待核实条目。旧条目没有创建时间时，以最早可用文件时间估算月份，不使用压缩包的 1980 年占位时间。
- 预留至少两倍普通文件总大小的额外空间。`backup/` 是独立副本，切换前在计划目录内组装新树。`original/` 是切换时移入的完整旧树，包含外部链接本身。不要清理这些目录或把它们作为新业务输入。框架旧自测与调试散件保存在 `.test-workbench/output-history/<id>/`。
- `journal.json`、`events.jsonl` 记录阶段和时间；`links.json` 记录副本的链接变换和无法解析的目标。`verification.json` 逐文件核对新副本（链接改变的页面使用变换后摘要），另核对任务和 Run 索引。`reports` 不是迁移必需步骤，不能用重建掩盖缺失来源。
- 同一计划再次应用返回已完成状态；整理后的目录重新预演显示 `noop: true`。回滚前会检查注册表、当前文件清单及原树；发现变化先人工核对。回滚保留切换后的目录，不执行覆盖式恢复。
- `npm test` 在独立临时工程运行框架回归，不复制本地业务目录、注册表或 `.env`。单项验证示例：`npm test -- test/output-transition.test.js`。
