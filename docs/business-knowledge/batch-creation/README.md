# 批创业务知识

测试方法从[测试方法索引](../methods/README.md)进入；账户授权和资产问题从[共用能力](../shared/README.md)进入。执行准备、绑定、项目内验收及仅删除创建记录的历史约定见[批创用例执行经验](execution-experience.md)，使用时核对本轮范围。

归属：智投业务／批创。包括配置及资产准备、圈素材与分配、发起创建、结果追踪和媒体产物核对。

主题主文档：[客户端付费小说](<client-paid-novel.md>)、[R3素材起量](<r3-material-boost.md>)、[头条智擎版素材圈选](<std-auto-material-selection.md>)（2026-10-20当前源码观察、三类圈选／分配／前端差异及36条无动作场景，非线上验收结论）。执行测法见[智擎素材圈选测试经验](<std-auto-material-selection-testing.md>)（落库优先、4421调试、三类造数与独立预期）。每个主题包含准备要求和验收方法，具体账号及数据实例归本次测试任务。

| 已积累资料 | 分类及使用范围 |
|---|---|
| [新媒体短篇接入微信小程序](new-media-short-wechat.md) | 手动／半自动入口、条件字段、渠道类型、账户与组织资产、接口和落库关系；明确区分需求、实测、源码线索和未验证项 |
| [半自动书单发起测试经验](semi-auto-launch-testing-experience.md) | 2026-10-21实测：书单/篇幅与账户关联、配置归属、明确选择渠道、跨页拆分、可见控件绑定、独立断言及Allure口径 |
| [手动批创完整流程测试方法](../../testing/manual-batch-create-method.md) | 从数据准备到配置、预览、提交和媒体核验；含本次样本与已验证范围，样本不作为通用业务常量 |
| [批创测试方法](../batch-creation-testing.md) | 通用业务方法：页面功能、正常发起创建、创建结果符合配置；生成时准备账号、数据、独立预期及媒体核对条件 |
| [提交批创后触发素材圈选测试方法](material-selection-trigger-testing.md) | 2026-11-07用户指导：提交批创后发起圈选流程，记录任务关联，按独立素材ID集合核对圈选/分配；实际入口参数和环境自动消费配置需核实，不重复触发 |
| [智擎素材圈选测试经验](<std-auto-material-selection-testing.md>) | 分层验收（UI mock／4421调试／落库优先）、三类造数、数量口径、`ad_tt_uni_project.video_material_ids` 断言；2026-10-20确认 |
| [客户端付费小说需求整理](../../requirements/client-paid-novel-20261012/requirement-summary.md) | 具体业务规则及缺口；仍须结合原始正文，V2用例是设计草稿 |
| [小说规则清单](../../requirements/client-paid-novel-20261012/rule-catalog.json) | 模块及创建主流程规则；阻塞项和清单不完整状态保留 |
| [小说历史创建记录](../../requirements/client-paid-novel-20261012/creation-main-flow-execution-20261013.md) | 历史批次及项目关联，不代表媒体侧完整验收，也不能继承到新用例 |
| [R3素材起量需求](../../requirements/r3-material-boost-20261013/README.md) | 2026-10-15用户确认属于批创；创建弹窗、看板入口、批量生效及下游结果均按该业务归属整理，原有证据状态保留 |

账户上传功能可作为创建前准备；账户分类资料放在[其他](../other/README.md)。圈素材指标条件属于批创选取规则，不等同于数据看板指标展示已验收。
