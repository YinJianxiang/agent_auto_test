# Market 项目资产

智投业务按[业务知识总索引](../../docs/business-knowledge/README.md)分为批创、管控、数据看板，知识索引另设其他。素材审核、账户分类归其他，未确认归属的资料也先放其他；分析和生成用例时查阅分类及原始证据，不自行推断业务归属。

批创业务需求分析与用例生成参考[批创业务测试知识](../../docs/business-knowledge/batch-creation-testing.md)，提前准备账号、数据与媒体结果核对条件。此文档为业务设计依据，不修改执行框架，也不恢复旧知识快照的自动加载。

本目录只放跨需求复用的项目配置与已核实资产。单个需求的规则、用例和执行记录分别放在 `docs/requirements/`、`cases/` 和 Run 目录，避免需求增长时把所有业务内容堆进项目配置。

| 位置 | 维护内容 |
|---|---|
| `system-catalog.yaml` | 稳定入口；通过 `imports` 组合 `config/` 下的系统分类、导航、运行环境和页面配置 |
| `config/systems/` | 每个系统一个配置片段；新增系统时增加片段并在入口注册 |
| `config/browser-scan.json` | 浏览器只读扫描策略 |
| `page-index.json`、`pages/` | 页面索引入口及按业务域拆开的页面证据；页面 ID 不可重复 |
| `reusable-flows.json`、`flows/` | 复用操作入口及按业务域拆开的已验证流程；流程 ID 不可重复 |
| `domains/` | 仅特定业务域使用的基准或适配代码，例如 `drama/metric-baseline.js` |
| `snapshots/` | 源码扫描及浏览器观察快照；不能直接当作当前业务规则 |
| `browser-scan/` | `current/` 当前索引、`runs/` 运行证据、`legacy/` 旧原始扫描 |

组合加载会拒绝循环引用、重复配置键以及页面/流程重复 ID。生成用例时仍需核对资产的适用范围和证据版本；配置文件存在不表示业务规则已审核。
