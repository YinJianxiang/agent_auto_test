# 数据看板业务知识

归属：智投业务／数据看板。包括查询与权限、数据粒度、筛选、聚合计算、排名、展示及导出。

统一主题入口：[头条／字节数据看板](bytedance/README.md)，已建立[过程管理](bytedance/process-management.md)和[消耗TOP10](bytedance/top-drama.md)主文档。下表保留原始证据导航，不代表另有一套规则。其他看板线索已登记但尚未完成提炼。

| 已积累资料 | 分类及使用范围 |
|---|---|
| [投放过程管理需求](../../requirements/process-management-20261013/requirement.md) | 选剧与素材生产、测剧、追剧等漏斗报表；名称包含“管理”但该需求主要是数据追踪及报表 |
| [已确认报表业务口径](../../runtime/drama-confirmed-rules.md) | R3收入归因、使用率公式及技术映射缺口；保留原确认范围 |
| [报表独立计算基准](../../../projects/market-system/domains/drama/metric-baseline.js) | 受控数据下的聚合及预期，索引引用代码而不修改它；不能代替上游ETL验证 |
| [消耗TOP10需求分析](../../requirements/top-drama-1166882899001025662/analysis.md) | 筛选、消耗排名、指标及AI数分；冲突与后续确认见同目录决定和执行证据 |
| [TOP10后续覆盖缺口审核](../../requirements/top-drama-1166882899001025662/coverage-gap-review-20261015.md) | 后续覆盖及待补证据，以当前审核结论为准，不能只看初始分析或历史PASS |
| [过程管理页面证据](../../../projects/market-system/pages/drama-process-report.json) | 定位参考，不能代替业务规则；使用前核对证据有效性 |
| [过程管理查询流程](../../../projects/market-system/flows/drama-report-query.json) | 复用查询动作，不能仅凭流程成功认定指标计算正确 |

生成测试设计时准备已知原始记录和干扰样本，独立计算预期，检查包含与排除集合、聚合粒度、时间范围、指标口径及适用权限。公式、空值、去重或时间边界不明确时列为待确认，不自行补写。

素材审核不属于数据看板，见[其他](../other/README.md)。不能仅凭存在统计、筛选、导出或操作按钮推断业务归属；归属未明确的资料先放其他。
