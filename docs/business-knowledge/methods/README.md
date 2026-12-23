# 测试方法

这里回答如何准备、执行和验证。具体功能应该如何工作，仍查对应业务主题和当前需求。

| 问题 | 唯一主入口 | 适用限制 |
|---|---|---|
| AI测试从哪里开始，Judge、Trace和Token如何结合 | [AI测试和方法](../ai/ai-testing-and-methods.md) | 方法主入口；业务规则、实现状态及执行证据分别核对 |
| 如何设计批创测试范围和独立预期 | [批创测试方法](../batch-creation-testing.md) | 页面功能、正常发起、实际创建结果三部分 |
| 如何走完手动批创流程 | [手动批创完整测法](../../testing/manual-batch-create-method.md) | 文中历史样本不作为当前默认数据 |
| 如何验证圈素材及实际分配 | [智擎素材圈选测试方法](../batch-creation/std-auto-material-selection-testing.md) | 按具体业务口径选择验证层级 |
| 如何准备测试数据 | [模块造数配方](../../test-data/README.md) | 配方保存方法，实际账号、ID及结果留本地 |
| 如何上传本地视频 | [素材上传方法](material-upload.md) | 独立工具上传和登记，最终记录和审核状态另行核验 |
| 如何核验管控结果 | [管控测试方法](../control/testing-method.md) | 区分自动任务与 DataControl |
| 如何覆盖看板小时维度 | [小时维度覆盖要求](../dashboards/hourly-coverage-testing.md) | 不用日合计代替小时验证 |
| 如何给Agent回答评分并校准 | [模型评分与人工校准](../../runtime/model-grading.md) | 语义辅助评分，硬断言不被模型分数覆盖；真实模型与人工样本需单独配置 |
| 如何设计AI类需求与问数挑战用例 | [AI需求测试方法](../ai/testing.md) | 先核对业务适用矩阵和独立预期，合理拒绝也可符合用例预期 |

现有方法正文保持原路径，避免破坏引用；新增入口不复制正文。历史执行经验仅作为有日期和范围的参考，不自动升级为当前验收规则。框架命令和阶段操作见 `docs/runtime/` 及对应技能，执行记录见本地 `output/`。
