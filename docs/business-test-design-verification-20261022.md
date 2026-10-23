# 专项设计与前置资源验证记录

日期：2026-10-22（Asia/Shanghai）。

新正式用例采用test_design v2，增加专项方法审阅和本地资源依赖核验。旧v1兼容。框架不自动创建业务资源，也不上传实例数据。

- npm test：232/232通过，日志 `.test-workbench/design-v2-full.log`。
- 专项回归：5/5通过，覆盖混合方法、缺项、循环/逆序依赖、关联缺失、环境、有效期、证据哈希、上游定义变更、无观察依据、条件不成立。
- 实际浏览器回归：错误环境在业务动作前阻断，正确证据执行成功并记录design_resources。
- 客户端测试目录doctor通过；agent:smoke与agent:failure-smoke均通过。正常Run：RUN-20261022022410-ae1911；故意业务断言失败Run：RUN-20261022022426-bf29fa。
- 试用目录：D:/Project/agent-auto-test-trial-20261020-navigation/agent-auto-test-1792476075135。
- 升级备份：上述目录 `.test-workbench/business-design-upgrade-1792635834071`。仅复制引擎、指引、文档与发布文件，认证和环境配置保留。
- 发布包：`.artifacts/releases/agent-auto-test-1792635712818.zip`。SHA256：DE42F44E284B0FC449E1FAB2B76F81F0FBBEC08FE552737D58D892F3ACBBE88D。

独立发布目录npm ci长时间未完成，已中止，未声称完成全新安装验证。上述发布版本在已有依赖的客户端测试目录通过浏览器流程。未执行真实业务写入，未完成DSH自主决策验收。

资源就绪检查验证本地记录的来源、版本和有效期；它不证明记录语义真实，也不实时重查业务系统。Agent需在实际执行前按资源易变性重新核验。清理字段登记要求，真正清理沿用任务资源机制。
