# 字节 DataControl：区分分组错误与动作错误

- 按[业务线与版本](../../../docs/business-knowledge/control/bytedance/business-lines.md)选[样本配方](../../../docs/test-data/control/datacontrol-bytedance.md)。测两层筛选时，固定项目条件换书剧，再固定书剧大盘改变项目条件，分辨是哪层排除了目标。聚合记录与实际动作对象分开核。
- 涉及[当日预估 ROI](../../../docs/test-data/control/client-pre-roi.md)时，先核渠道日输入是否完整。刷新影响整批，未获整批授权不触发；缓存专项只读精确键，不写预期值。
- 筛选优先无收件人预警。按[指定触发](../../../docs/business-knowledge/control/bytedance/manual-trigger.md)仅传本轮规则 ID；受理后查最终命中对象。测[项目调价](../../../docs/business-knowledge/control/bytedance/single-title-bid.md)时留存原价、状态和预算，核方向、幅度、频次及刷新后的媒体值，人工恢复另记。异常参照[执行复盘](../../../docs/business-knowledge/control/bytedance/execution-lessons.md)。
