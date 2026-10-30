# 智投业务知识索引

业务知识维护规则、字段和计算口径；准备数据从[模块造数配方](../test-data/README.md)进入，执行共用现有fixture工具，实例及运行证据留在本地。

2026-10-15按用户确认的业务划分整理：智投业务分为**批创、管控、数据看板**，知识索引另设**其他**，收纳不属于上述分类或归属尚未确认的资料。不得仅凭页面有统计、任务调度或规则配置就推断业务归属。

组织方式见[知识架构与测试流程](architecture.md)，原始资料盘点见[来源清单](source-inventory.json)。业务主题主文档集中讲规则、链路、测试准备要求、验收及缺口；实际账号、数据ID和运行证据属于本次任务，不与可复用知识混放。

| 业务块 | 范围 | 已积累知识入口 |
|---|---|---|
| [批创](batch-creation/README.md) | 创建前配置及资产准备、圈素材及分配、发起批创、创建结果与媒体实际产物核对 | 批创测试方法、客户端付费小说、R3素材起量、[智擎素材圈选测试经验](batch-creation/std-auto-material-selection-testing.md) |
| [管控](control/README.md) | 配置自动执行任务（暂停/删除）与 DataControl 字节管控（两套勿混） | [自动任务表路由](control/auto-pause-delete-routing.md)、[SQL圈选测法](control/sql-selection-testing.md)、[分层验收](control/testing-method.md)；DataControl：[造数](control/bytedance/seed-preparation.md)、[业务线](control/bytedance/business-lines.md) |
| [数据看板](dashboards/README.md) | 已有报表及看板相关资料 | [头条／字节主题入口](dashboards/bytedance/README.md)、过程管理、消耗TOP10及对应报表口径 |
| [其他](other/README.md) | 独立业务及归属未确认资料 | 素材审核、账户分类、历史共用源码知识 |

## 已有资料的分类方式

本次采用业务目录和来源索引整理已有知识，原始文件保留原位，避免需求行号、文件摘要、页面证据和历史执行引用失效。账户上传可作为批创准备；账户分类单独放在其他，不归管控。

素材审核整体放在其他，不因其中有筛选、统计或导出就拆入数据看板，也不把审核和分配动作推定为管控。R3素材起量经用户确认属于批创，整项归入批创，不按创建弹窗或看板入口拆分。其余资料分类有疑问时先放其他，待业务归属明确后调整。

需求正文、规则清单、审核结论和执行证据仍放在 `docs/requirements/`；通用测试框架机制仍放在 `docs/runtime/`、`docs/framework/`。分类索引不把需求草稿或历史运行提升为当前已验证知识，各资料的原有日期、适用范围、待确认项和执行状态继续有效。

## 生成用例时使用

2026-10-20补充：[新媒体短篇微信批创](batch-creation/new-media-short-wechat.md)、[账户与资产组织](other/account-authorization-assets.md)、[手动批创完整测法](../testing/manual-batch-create-method.md)。主题知识保留适用范围与证据状态；当前账号、模板及执行对象以任务准备实例为准，历史通过结论不自动继承。

先确定需求涉及哪些业务块，再读取对应分类中的原始规则及证据；跨块需求分别设计验收并关联端到端结果。批创按页面功能、正常发起创建、创建结果符合配置三部分准备账号、数据和独立预期。管控和数据看板按各自业务规则设计，不能机械套用批创的媒体创建检查。

默认按黑盒准备数据、用户流程配置规则、触发、核对最终记录。造数质量见[数据准备要求](../runtime/business-like-test-data.md)；母本、账号关联及标识检查保留，内部读取端、队列和命中集合用于失败后可选诊断。当前账号、母本ID及查询结果留在本地任务目录。

此目录是分析及生成阶段的知识入口，没有修改生成器、执行器、权限、断言契约或运行配置，也没有恢复旧知识快照的默认加载。

## 共用技术资料

- [源码目录快照](../../projects/market-system/snapshots/source-catalog.yaml)：技术导航，不能直接当作当前验收预期。
