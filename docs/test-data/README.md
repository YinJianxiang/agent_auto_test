# 模块造数配方

准备业务数据从[统一造数技能](../../skills/test-data/SKILL.md)进入。先按功能选择模块，再读取该模块引用的业务知识。共用质量要求见[业务数据准备](../runtime/business-like-test-data.md)，执行能力见[公共执行说明](execution.md)，MySQL、Redis 的统一入口和旧工具边界见[迁移清单](../runtime/database-inventory.md)。

| 模块 | 适用功能 | 配方 | 当前状态 |
|---|---|---|---|
| control/auto-pause-delete | 配置自动执行任务，TtAutoPauseDeleteRule 暂停/删除 | [项目与窗口累计消耗](control/auto-pause-delete.md) | 已有 qat215 路由依据；实际环境、账号、母本需本轮核验 |
| control/client-pre-roi | 头条付费小说和短剧当日预估 ROI | [双线复算与缓存](control/client-pre-roi.md) | 独立计算及两轮编排；真实验收必须有当日隔离行及刷新后的 Redis 证据 |
| control/datacontrol-bytedance | DataControl 多指标、小时、ROI、单书剧大盘 | [字节管控样本](control/datacontrol-bytedance.md) | 方法已迁移；原场景目录过期，具体公式与表仍需按场景复核 |
| control/datacontrol-kuaishou | 快手客户端免费短剧广告组筛选、公式、多天/小时组合 | [快手管控样本](control/datacontrol-kuaishou.md) | 包含规则保存值与造数人员归属核对、前置错误处理；渠道执行未验收 |
| dashboards/free-project-book-name | 2321 免费短剧项目书名回填 | [项目日报样本](dashboards/free-project-book-name.md) | 复用真实有效账户、同类型母本与真实书籍；仅写配置测试库，执行结果留本地 |
| dashboards/client-key-behavior | 客户端免费短剧关键行为指标 | [项目与广告加权指标样本](dashboards/client-key-behavior.md) | 已核实日报模型与广点通母本方法；实际账号、关联及字段尺度每轮重验；渠道源模型与媒体拉取映射不据此视为已验证 |
| assets/client-app-import | 3101 客户端 APP 资产导入 | [客户端 APP 导入样本](assets/client-app-import.md) | 已核查模板及客户端付费短剧关联要求；执行结果及实例留本地 |
| assets/book-list-upload | 3408 书单/剧单上传准备阶段 | [书单上传样本](assets/book-list-upload.md) | 只验收上传及保存时，核对具体分支，不将配置补全误判为最终广告提交 |
| assets/material-adx-rankings | 三方素材池、素材排行榜入口样本 | [三方与排行榜样本](assets/material-adx-rankings.md) | 已实测新视频上传、审核、三方关联与默认今日排行榜样本及列表可见；维度筛选分支未实测，当前上传命令未内置造数参数 |
| batch-creation/std-material-hq-metrics | 客户端付费小说按ARPU、ROI_H24等指标圈选优质素材 | [优质素材指标圈选样本](batch-creation/std-material-hq-metrics.md) | 2026-11-07已实测上传、素材资格准备、`_cltplay`统计写入（`pline_form=cltmain`）、页面建规则与提交、组合集合核对；独立公式和媒体创建不据此判通过；页面方法已补充，不含账户刷新 |

以上是已整理的模块，不代表其他模块已具备可执行配方。看板、批创及其他功能按各自数据模型补充；历史需求中的造数文件、脚本和运行结果仍是实例来源，不能直接当作默认配方使用。

## 新增或更新配方

按数据模型及依赖关系划分模块；同一数据模型的业务线、版本和场景作为配方参数。分别写明：

- 适用功能、排除范围、来源版本和证据状态；引用业务知识中的规则、表路由和公式。
- 输入参数、有效账号及同类型母本筛选条件；必要的对象、身份和表间关联。
- 可修改字段、业务日期和精度、正例/反例/边界样本与独立预期。
- 公共执行方式、写入库回读条件、本地证据和精确清理方法。
- 未确认的表、字段、公式或版本缺口，禁止把待复核方法标为可直接执行。

配方保存可复用方法；账号、母本ID、连接配置、SQL实际参数和运行证据保存在本地任务目录。一次执行成功不自动扩大配方适用范围。新增模块时更新本索引；通用约束只维护在共用文档中。
