# 字节广告管控：业务线与知识查询

平台均限定为字节广告管控。业务线名称中的“客户端”或“新媒体”不是另一媒体平台，不能误归为跨平台管控能力。

本表是 **DataControl**（`ad_control_skill`）业务线与公式盘点，**不是**「配置自动执行任务」的 pline 能力矩阵。自动暂停/删除仅支持其消耗路由中的业务线，且指标只有窗口累计消耗；**`cltmain`/`cltplay` 非全域走 `ad_advertiser_client_pay_project_day`**。自动任务口径见[表路由](../auto-pause-delete-routing.md)。

以下为2026-10-15读取原业务线文档头部的盘点，不是授权统计。“指标数”是文档中当前唯一指标数量，不代表可执行数量。

| 业务线 | 编码 | 文档指标数 | 候选公式／待补充 | 原资料 |
|---|---|---:|---|---|
| 客户端付费小说 | cltmain | 18 | 16／2 | [正文](D:/Project/ad_control_skill/.cursor/skills/ad-control-knowledge/knowledge/业务线/客户端-付费小说（cltmain）.md) |
| 客户端付费短剧 | cltplay | 16 | 14／2 | [正文](D:/Project/ad_control_skill/.cursor/skills/ad-control-knowledge/knowledge/业务线/客户端-付费短剧（cltplay）.md) |
| 客户端免费短剧 | syhplay | 20 | 20／0 | [正文](D:/Project/ad_control_skill/.cursor/skills/ad-control-knowledge/knowledge/业务线/客户端-免费短剧（syhplay）.md) |
| 头条端原生付费 | cpsdy | 24 | 22／2 | [正文](D:/Project/ad_control_skill/.cursor/skills/ad-control-knowledge/knowledge/业务线/头条端原生-付费（cpsdy）.md) |
| 头条端原生免费 | cpsdyfree | 27 | 25／2 | [正文](D:/Project/ad_control_skill/.cursor/skills/ad-control-knowledge/knowledge/业务线/头条端原生-免费（cpsdyfree）.md) |
| 新媒体短剧 | xmtplay | 28 | 26／2 | [正文](D:/Project/ad_control_skill/.cursor/skills/ad-control-knowledge/knowledge/业务线/新媒体-短剧（xmtplay）.md) |
| 新媒体免费短剧 | cpsvideomf | 26 | 24／2 | [正文](D:/Project/ad_control_skill/.cursor/skills/ad-control-knowledge/knowledge/业务线/新媒体-免费短剧（cpsvideomf）.md) |
| 新媒体免费小说 | cpsfree | 6 | 6／0 | [正文](D:/Project/ad_control_skill/.cursor/skills/ad-control-knowledge/knowledge/业务线/新媒体-免费小说（cpsfree）.md) |
| 新媒体短篇 | cpsshort | 0 | 0／0 | [正文](D:/Project/ad_control_skill/.cursor/skills/ad-control-knowledge/knowledge/业务线/新媒体-短篇（cpsshort）.md) |

短篇文档计数为0只表示当前整理缺口，不表示业务没有指标。客户端业务线文档覆盖广告、渠道、项目和负责人维度，其他文档头部列广告、渠道、项目；具体组合是否可用必须查完整场景。

## 读取顺序

1. 选对应业务线正文，核对维度、投放版本、投放方式、时间和聚合条件。
2. 按[目录契约](D:/Project/ad_control_skill/docs/knowledge-catalog.md)区分前端矩阵、授权facts和seed recipe。前端矩阵负责页面可选项，不独立决定可造数。
3. 确认目录与兼容源摘要一致，再按exact scenario key查询facts；已授权后按同一key读取recipe。公式、表或字段不明确时保留缺口，不能用其他业务线补齐。
4. 将指标配方与范围过滤、小时窗口及可选书剧大盘层组合成当前测试准备清单，再计算独立预期。

当前目录已过期，不能根据其历史337个场景、150个指标等计数推断现有授权能力。原Skill描述白名单为空；旧README中存在实测授权链路介绍，两者不等同于当前授权事实。本次不重建目录、不查询近似key、不回写授权。

日公式、小时公式、写入列及舍入规则可能在同文档中存在差异，执行前应对具体场景核对，不能把候选说明复制为确定预期。原公式资料整体保留原位，通过来源摘要追溯，避免复制九份公式表后产生版本分叉。
