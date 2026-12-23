# 仓库目录约定

| 目录 | 用途 | 是否作为长期源码 |
|---|---|---|
| `tools/` | 通用用例生成、绑定、执行与报告框架 | 是 |
| `test/` | 通用框架测试 | 是 |
| `core/` | 通用核心逻辑 | 是 |
| `output/` | [按分类定位条目](runtime/output-layout.md)；入口 `index.html`，条目根保留 `manifest.json` | 否，Git忽略 |
| `<条目>/01-需求文档/` | 需求正文、图片与附件；`工作流资料/` 保存工作流、规则、审阅和任务 | 否，Git忽略 |
| `<条目>/02-测试用例/` | 版本化生成输入、草稿、绑定与可执行用例 | 否，Git忽略 |
| `<条目>/03-执行记录/`、`<条目>/04-测试报告/` | 逐轮、逐用例执行证据与固定报告入口 | 否，Git忽略 |
| `docs/framework/` | 架构、路由和知识库接入等长期设计说明 | 是 |
| `docs/archive/` | 已完成评估、旧用例备份等历史证据，不参与当前执行 | 否 |
| `docs/runtime/` | 框架运行机制文档；现有 `drama-*` 文件为特定需求的历史记录 | 是，历史记录须标明范围 |
| `docs/business-knowledge/` | 总索引→批创/管控/数据看板/其他→主题主文档；规则、准备要求、验收及证据引用 | 是 |
| `ops-tools/<工具>/` | 独立运维/测试数据辅助工具，不耦合主框架 | 是 |
| `projects/`、`environments/` | 项目特定知识、页面索引和环境定义 | 是 |
| `scripts/` | 项目脚本和一次性任务入口；新独立工具优先放 `ops-tools/` | 视脚本用途 |
| `.test-workbench/` | 本机配置、认证、缓存、锁、框架自测和历史兼容索引 | 否，Git 忽略 |
| `.artifacts/`、`.auth/` | 本地构建/认证产物 | 否，Git 忽略 |

客户端付费小说示例：主题知识在 `docs/business-knowledge/batch-creation/client-paid-novel.md`，生成输入在 `cases/sources/client-paid-novel.json`，V4设计草稿在 `cases/generated/client-paid-novel-v4.json`；旧版生成文件及031部分绑定已删除。主题保存可复用测试准备要求，具体账号、数据ID、配置版本及授权由当前任务落实。账户同步与标准智擎版任务工具在 `ops-tools/`；现场探查在 `.test-workbench/experiments/client-paid-novel/`。正式执行结果由现有TestTask/Run保存。

原先散在仓库根目录的 10 个历史 `tmp_*` 文本和调试截图已移入 `.test-workbench/legacy-root-scratch/`，保留原文件以便追查。后续产生的新临时文件统一放入 `.test-workbench/`。
