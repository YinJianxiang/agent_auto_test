# 管控业务知识

归属：智投业务／管控。

默认黑盒验证：准备数据、配置规则、触发、核对最终记录。造数按[准备要求](../../runtime/business-like-test-data.md)保留有效隔离账号、同类型母本、必要关联和业务ID检查。内部读取端、队列和命中集合只用于专项测试或失败后可选诊断。

数据准备统一直接写环境指定测试数据库，只回读该写入库；不增加ADB写入、同步等待或读取端校验。最终记录缺失如实报告，内部专项诊断仅在用户明确要求时另行开展。

造数与验收前先按业务入口选择对应的管控类型。

准备数据从[模块配方索引](../../test-data/README.md)进入；下表知识文档维护业务口径，模块配方维护母本选择、样本构造和清理方法。

| 能力 | 说明 | 知识入口 |
|---|---|---|
| **配置自动执行任务**（暂停/删除） | `TtAutoPauseDeleteRule`：创建窗 + 负责人 + 窗口累计消耗 | [表路由与造数](auto-pause-delete-routing.md)（含 pline→day；**`cltmain`/`cltplay`→`client_pay_project_day`**）、[SQL 圈选测法](sql-selection-testing.md)、[分层验收](testing-method.md) |
| **DataControl 字节广告管控** | `ad_control_skill`：多指标、小时、ROI、大盘等 | [字节主题](bytedance/README.md)、[造数方法](bytedance/seed-preparation.md)、[业务线盘点](bytedance/business-lines.md) |
| **快手客户端免费短剧管控** | 广告组筛选、52 项单指标时间与判断方式矩阵、公式反例、定向触发和造数清理；渠道号维度执行尚未验收 | [快手主题](kuaishou/README.md) |

自动暂停/删除知识已按2026-10-27的 `qat215` 核对。问「付费小说暂停用哪张表」时，分别看[项目与消耗表路由](auto-pause-delete-routing.md)：`cltmain`/`cltplay`/`syhplay`的标准智擎项目走uni中的STD行，创建窗使用 `media_create_time`；付费小说/短剧消耗走CLIENT_PAY，免费短剧走HM。旧案例的ubmax口径不作为当前默认。

不要用 DataControl 的 day 表配方或 `ad_data_control_log` 验收自动暂停/删除；也不要把自动任务的 ubmax/uni 项目表套到 DataControl 场景。

账户分类不属于管控，已归入[其他](../other/README.md)。素材审核也放在其他。R3 素材起量属于[批创](../batch-creation/README.md)。

本次仅收录业务与造数知识；原 Skill 执行流程留在原项目，本仓库执行框架未改。其他媒体须另建主题，不能直接套用字节表口径。
