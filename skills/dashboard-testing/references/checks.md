# 选择能区分错误的样本

- **分类**：依[新老剧口径](../../../docs/business-knowledge/dashboards/bytedance/client-dashboard-age.md)固定投放版本，选自然日边界两侧的剧，分别核分类和列显隐。
- **关键行为**：按[指标口径](../../../docs/business-knowledge/dashboards/client-key-behavior-metrics.md)选适用媒体，用[不同权重的分段输入](../../../docs/test-data/dashboards/client-key-behavior.md)识别误取平均值。测零分母时避免样本先被全零过滤，分开核明细与合计。
- **项目书名**：按[回填配方](../../../docs/test-data/dashboards/free-project-book-name.md)用真实目录校验同书多项目或跨页名称，不以列表接口自证。目录冲突先查明，不写缓存修结果。
- **排名**：参照[消耗 TOP10](../../../docs/business-knowledge/dashboards/bytedance/top-drama.md)，用截点内外候选和跨投放方式的同剧检查过滤、去重及名次变化，避免把局部结论外推到透视表。
