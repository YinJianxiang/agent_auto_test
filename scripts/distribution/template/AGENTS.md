# 项目能力入口

测试任务先运行`npm run code-assist -- status`。本地源码已配置时init加`--with-code`，按`docs/runtime/code-assisted-testing.md`完成代码证据审阅；仓库路径与源码证据仅保存在本地`.test-workbench/`，知识库保留通用方法。

准备测试数据按`docs/experience-workflow.md`的测试数据边界执行，实例数据留在本地任务目录。新正式用例按`docs/business-test-design.md`选择专项方法、登记资源依赖和本地核验；缺失或过期前置阻断执行。

收到用户纠正、明确业务口径或可复用测试指导时，按`docs/experience-workflow.md`将脱敏原话及适用范围捕获为候选。新工作流在规则设计前登记knowledge检索审阅，诊断后登记feedback；采用的经验需关联实际用例。

接到需求测试、继续测试或失败诊断任务时，先读`skills/agent-workflow/SKILL.md`，运行`npm run agent -- init/next`获取当前阶段、缺口和命令。按真实产物推进；只有获取文档时使用文档读取入口。

需要读取 TAPD 或钉钉文档时，先阅读 `skills/requirement-document/SKILL.md`，使用本项目 `npm run requirements -- fetch`。本包包含直接连接钉钉文档 MCP 的实现；检查配置和命令结果后再判断是否可用。

运行 `npm run doctor` 检查安装条件；`npm run requirements:smoke` 用本地模拟 MCP 验证完整文档读取链路，不访问真实文档。真实访问需在本包 `.env` 配置目标环境凭证。安装和使用入口见 README.md。

需要从需求生成正式业务用例时，按`docs/requirement-understanding.md`建立来源可追溯的规则清单，使用rules-init/rules-check和cases bind。关键词候选、未确认推断或扩展范围不能直接绑定为正式验收；明确规则由Agent审阅，无需重复询问用户。
