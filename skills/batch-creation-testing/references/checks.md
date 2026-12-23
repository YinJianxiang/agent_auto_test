# 按发起方式定位风险

|需求中的变化|优先核实的问题与追加阅读|
|---|---|
|账户、产品或渠道增加|[拆分规则](../../../docs/business-knowledge/batch-creation/creation-rules.md)：新增的是候选、任务、渠道、项目还是创意？用不等长的两池和有余数的末组区分轮询与叉乘；复用父级单列。快手直接查[快手专项](../../../docs/business-knowledge/batch-creation/kuaishou.md)，不能套头条。|
|模板、引用、切线或切平台|[配置链路](../../../docs/business-knowledge/batch-creation/creation-flow.md)：比较新建、旧模板缺字段、引用后覆盖、切回原值、预览在途中变更；区分隐藏、清空、传空、不传与服务默认。只改展示不扩大至真实创建。|
|新增排重、许可、素材阈值|[素材专项](../../../docs/business-knowledge/batch-creation/material-allocation.md)：先问在哪一步、何标识、谁共享、何时失效、重提是否沿用旧版。准备同主体两户与异主体一户、交叠池与独占项，核过滤前后、跳过后归属和实际挂载。|
|状态、异常、重试或删除|[生命周期](../../../docs/business-knowledge/batch-creation/task-lifecycle.md)：谁还在等、失败是否共享上游、已成功层会不会重复？先保留原失败证据；按同层目标逐户对账，不把汇总文字当媒体结论。|

- **手动或书单发起**：对照[批创分支](../../../docs/business-knowledge/batch-creation/README.md)，将预览与正式提交分开取证。跨页选择核实际书籍、账户和渠道集合，避免旧抽屉残留。测[广点通客户端短剧](../../../docs/business-knowledge/batch-creation/client-gdt-short-drama.md)时切平台后复核应用、定向和创意，分别统计商品和渠道。
- **自动投放**：按[工具说明](../../../ops-tools/README.md)核版本、规则来源与本轮授权；不混用个人版和标准智擎规则，不用自动投放代替素材圈选。
- **提交后圈选**：按[优质素材配方](../../../docs/test-data/batch-creation/std-material-hq-metrics.md)先核上传资格及书籍关联，再准备仅一项指标不满足的对照。按[圈选方法](../../../docs/business-knowledge/batch-creation/material-selection-trigger-testing.md)查本批任务是否已自动消费，不叠加手动触发。用候选集合核各项目实际素材 ID，不以调试预览证明分配或媒体创建。
