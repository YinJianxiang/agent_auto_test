# 项目能力入口

知识检索与复核见 `docs/knowledge.md`。用 `npm run knowledge -- search --query "快手管控"`（换成本次主题）查找资料，按命中模块阅读 `skills/<模块>-testing/SKILL.md`、引用的方法和 `docs/case-templates/README.md`。检索命中不是已确认规则；发布包不含本机历史用例、经验实例或凭证。仅使用无头浏览器。

用户要求匹配需求、先冒烟再全量、失败后本人卡片确认提单或拒绝并结束时，使用`skills/acceptance-workflow/SKILL.md`和`npm run acceptance -- help`。

业务产物按 `docs/runtime/output-layout.md` 的 output v2 分类，入口为 `output/index.html`。从 CLI 返回路径继续，不按标题或 Run ID 拼目录；脚本用 `store.requirement` 定位条目、`store.area` 定位区域，工作流资料在 `01-需求文档/工作流资料/`。需求准备数据随条目保存，独立造数归入 `data` 分类。`.test-workbench/` 保留本机状态、计划与备份；历史迁移先预演并核对计划，未经授权不执行迁移或回滚。

准备业务测试数据时先读 `skills/test-data/SKILL.md`，从 `docs/test-data/README.md` 按模块选择配方。MySQL、Redis 按需用 `npm run data -- …` 或 `tools/data/session.js`；入口与兼容边界见 `docs/runtime/database-inventory.md`。保留既有 Run fixture；新用例需额外只读核验时用 `assert-data`。只使用本项目 `.env`，不直连驱动、不借用其他工程、MCP 或历史临时脚本。缺配置或授权时报告阻塞，不自行扩权。

默认只在授权测试写入库造数、回读，不写 ADB、不等待同步、不增加读端或 Redis 前置。规则走用户流程，任务和动作记录由业务生成；仅在缓存为验收对象或明确授权诊断时查精确键，不写预期值。清理只限本轮所有且可核实的对象，保留操作号和脱敏结果；提交不明或清理中断先按 `docs/runtime/fixture-crash-recovery.md` 核对，禁止重放。

测试任务先运行`npm run code-assist -- status`。本地源码已配置时init加`--with-code`，按`docs/runtime/code-assisted-testing.md`完成代码证据审阅；仓库路径保存在本地 `.test-workbench/`，源码审阅证据保存在对应条目的 `01-需求文档/工作流资料/`，知识库保留通用方法。

测试默认按黑盒流程：准备数据、用户流程配置规则、触发、核对最终记录中的目标对象。读库映射、队列和内部命中集合属于失败后可选诊断。造数按`docs/runtime/business-like-test-data.md`保留有效隔离账号、母本、业务ID和关联检查；实例按`docs/experience-workflow.md`保留在本地。正式用例按`docs/business-test-design.md`登记必要资源。

收到用户纠正、明确业务口径或可复用测试指导时，按`docs/experience-workflow.md`将脱敏原话及适用范围捕获为候选。新工作流在规则设计前登记knowledge检索审阅，诊断后登记feedback；采用的经验需关联实际用例。

接到需求测试、继续测试或失败诊断任务时，先读`skills/agent-workflow/SKILL.md`，运行`npm run agent -- init/next`获取当前阶段、缺口和命令。按真实产物推进；只有获取文档时使用文档读取入口。

每次生成或优化用例后，主动按[生成后复核](docs/generation-review.md#生成后对照原文复核)先独立读原文再比对，补漏、修正并复核受影响场景，交付完整清单及简短摘要。只生成用例时 init 加 `--cases-only`，不绑定、不执行。

执行工作流v4在绑定后登记preparation，在诊断和feedback后执行closeout；字段和完成条件见`docs/runtime/workflow-completion.md`，报告未核验不当作已交付。

需要读取 TAPD 或钉钉文档时，先阅读 `skills/requirement-document/SKILL.md`，使用本项目 `npm run requirements -- fetch`。钉钉通过已安装的 DWS CLI 读取，检查登录态、组织和文档权限。报告收件人仅从`.env`配置，见`docs/runtime/dingtalk-cli.md`。

运行 `npm run doctor` 检查安装条件；`npm run requirements:smoke` 用离线 CLI 进程夹具验证文档读取链路，不访问真实文档。真实访问需 DWS 登录及文档权限。安装和使用入口见 README.md。

从需求生成用例时，先按`docs/generation-review.md`读取项目业务知识、划分等价类并选择边界与必要组合，使用版本2记录样本选择及复核；经验无匹配不代表业务知识已读。正式用例按`docs/requirement-understanding.md`建立来源可追溯的规则清单，使用rules-init/rules-check和cases bind。关键词候选、未确认推断或扩展范围不能直接绑定为正式验收；明确规则由Agent审阅，无需重复询问用户。
