---
name: agent-workflow
description: 在DeepSeek Harness、Codex或其他能执行本地命令的Agent中，从需求开展测试、继续未完成测试或分析测试失败时，使用项目阶段指引及证据门禁。
---

数据操作按[入口清单](../../docs/runtime/database-inventory.md)选择，不改变阶段门禁。只用本项目 `.env`，不调用外部数据库插件、裸驱动或历史脚本；授权或配置不足只阻塞依赖项，不自行换库或扩大权限。

- 设计及绑定：额外数据库预期须独立计算；需要时用[只读断言](../../docs/runtime/data-assertions.md)，不要用 SQL 写入代替用户动作。普通用例无需 Redis 健康检查。
- preparation：按[造数技能](../test-data/SKILL.md)核对有效母本、隔离和恢复依据；保留旧 fixture，补充样本走[统一数据会话](../../docs/runtime/agent-data.md)，仅回读写入库。未预期的缓存不作为就绪条件。
- run 与 diagnosis：按最终业务结果验收。只在授权内查必要字段及精确键；区分准备失败、提交未确认和断言不符，保留操作号、脱敏差异及清理回读证据。中断先按[恢复分流](../../docs/runtime/fixture-crash-recovery.md)核对，不能因超时重放写入或业务提交。

在实际项目根目录执行。若工作区只是外层试用目录，先进入包含package.json、tools和skills的子目录。

准备业务数据时先读[统一造数技能](../test-data/SKILL.md)，从[模块配方索引](../../docs/test-data/README.md)选择对应方法；业务知识维护规则和公式，模块配方引用，执行共用fixture工具。

新任务先运行 `npm run code-assist -- status`。本地仓库已配置时，下面的init增加 `--with-code`，按[本地代码辅助测试](../../docs/runtime/code-assisted-testing.md)在knowledge之后完成code收集与审阅，再确定范围和规则。代码用于页面定位、接口链路、数据依赖及变更影响；源码路径从本地配置读取，报告留在本地任务目录，验收预期仍引用需求。明确要求代码辅助但配置缺失时，报告具体缺口；未要求且无配置可按原流程测试。

```powershell
npm run agent -- init --url "<需求链接>" --title "<需求短名>" --goal "<本次授权测试范围>"
npm run agent -- next --workflow <init返回的workflow路径>
```

业务产物统一保存在 `output/`；命名、历史迁移及每条用例执行留痕见[产物目录](../../docs/runtime/output-layout.md)。读取结构化返回的status、stage、instruction、commands；argv是参数数组，不拼接为可执行shell文本。按当前阶段完成动作后登记真实产物，再调用next：

```powershell
npm run agent -- record --workflow <workflow.json> --stage evidence --file <实际文档证据.json>
```

新工作流v3先完成knowledge检索审阅，再登记scope业务阶段范围，然后进入rules、cases、bound、task、run、diagnosis，最后登记feedback。按[业务阶段覆盖](../../docs/business-coverage.md)明确选择业务类型；批创必须覆盖配置、提交、批次结果、媒体核验。每阶段关联具体步骤，缺资源保留阻塞用例；排除项精确引用用户指导，不自动扩大到依赖链。字段、命令和诊断格式见[操作流程](../../docs/agent-workflow.md)，规则格式见[需求理解](../../docs/requirement-understanding.md)。next和record只检查和指导，不替Agent填写业务语义或授权写入。

knowledge与生成阶段按[知识阅读和覆盖复核](../../docs/generation-review.md)执行：先读项目业务知识索引及适用方法，再检索经验；经验为0不能结束业务知识阅读。生成前划分等价类，选择代表值、边界及必要组合；生成后按版本2记录覆盖、样本选择和复核。框架提示遗漏与重复候选，允许保存草稿；具体业务维度和等价性由Agent理解，不写入框架。

用户纠正操作、补充业务口径或确认测试方法时，按[经验闭环](../../docs/experience-workflow.md)将脱敏原话、消息来源及明确范围写入指导文件，运行experience capture形成候选；Agent审阅类别、触发条件、处理方式和例外后再publish。明确用户业务指导可在原范围内登记user-confirmed，不重复索要确认；操作经验验证后才登记verified。任务开始检索并逐项记录采用/参考/拒绝，采用项关联实际用例；任务结束按Run证据回流，单次PASS不自动发布、扩大范围或替代旧经验。

Agent负责：阅读原型与正文、确认实际缺口、在正确页面观察控件、准备有授权的数据、审阅规则与断言、解释真实执行结果。阶段返回ANALYST_ACTION_REQUIRED时继续做明确的分析工作；只对缺失账号/数据/业务预期等依赖询问用户，不把所有明确规则重新要求确认。

默认按黑盒流程执行：准备数据、通过用户流程配置规则、触发、核对最终记录中的目标对象。最终记录满足用例预期即验收通过；在等待期限内没有预期记录则报告未达到预期，不把无记录表述为内部零命中。读库映射、队列、内部命中集合和源码SQL仅在用户明确要求专项诊断时检查，不作为默认前置或验收项。

造数统一直接写环境配置的测试数据库，使用默认`fixture_policy.readiness_mode: direct-database`，只回读写入库确认保存。准备流程不增加ADB写入、同步等待、读取配置解析或执行器映射检查。失败后也不自行扩大成ADB验证流程；只有用户明确要求专项诊断时再处理。规则仍通过页面保存，最终任务和动作记录必须由业务触发产生。

准备数据按[接近业务实际的造数流程](../../docs/runtime/business-like-test-data.md)核验有效隔离账号、同类型母本、必要关联、业务ID及隔离范围。业务数据资源声明`kind: business-test-data`；规则等被测对象通过正常用户流程创建。实例和清理记录按[测试数据边界](../../docs/experience-workflow.md#测试数据边界)留在本地。

新正式用例采用test_design.version=2，先按[专项测试设计与资源依赖](../../docs/business-test-design.md)选择看板、流程、批创或混合方法，逐项关联验证步骤或说明不适用。按依赖顺序准备资源并核对关联，保存本地核验来源、环境、有效期及清理要求；资源未就绪时保留草稿，停止依赖操作。方法检查项只提示覆盖方向，业务预期仍来自审阅后的规则。

生成正式用例时按[结构化测试方案](../../docs/structured-test-design.md)填写每步的对象、输入、完成条件、独立预期、证据和停止条件。design阶段先用cases design登记详细方案，再观察绑定；每个设计步骤映射动作及断言，新增动作超出设计时先审阅方案。静态设计/绑定就绪与运行时前置通过分开报告，按步骤核对实际动作和证据。

绑定定位器前观察对应页面的DOM、URL、控件属性和截图，优先使用可访问角色、标签及稳定标识。页面变化时核对是否同一控件/业务对象，修复后重新绑定及预检，保留旧文件。更换页面、扩大规则或调整预期需回到规则层审阅，不能只改定位器继续。

执行前用`agent preflight`检查，不以底层dry-run退出0代表所有用例可执行。EXECUTION_READY时用`agent execute`委托现有执行器；仅执行任务已授权范围。RECONCILIATION_REQUIRED、BUSY_OR_INTERRUPTED或执行失败后先核对Run、未完成写入和清理，保留现场，不自动重放创建动作。

完成后读实际报告、结构化差异与截图，按diagnosis格式逐用例回答测什么、失败在哪步、预期/实际及原因；区分证实的根因和推断。缺证据时明确未验证，不从空白截图或接口成功推定通过。失败回归先列出受影响规则和拟新增场景，审阅后创建新Run，不能覆盖旧证据。

COMPLETE表示登记范围已执行且有诊断，仍须读取execution_outcome、business_counts和requirement_inventory_complete；流程完成不等于需求全通过。最终答复给实际范围、结果、剩余缺口及可追溯证据。

本技能不包含模型客户端。`agent:smoke`与`agent:failure-smoke`只验证本地CLI/浏览器流程，不能声称已通过DeepSeek Harness客户端自主决策验收。
