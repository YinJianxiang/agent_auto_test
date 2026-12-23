---
name: agent-workflow
description: 在DeepSeek Harness、Codex或其他能执行本地命令的Agent中，从需求开展测试、继续未完成测试或分析测试失败时，使用项目阶段指引及证据门禁。
---

智投后台登录前执行 `npm run market:session`。核对地址或排查连接失败时，在本项目执行 `npm run --silent market:session -- --url-only`，记录返回的配置文件路径与后台地址。临时 HEAD 探测只使用本次返回的 baseURL，页面观察通过 `tools/market-session.js` 的 `internal(browser)` 进入。禁止从历史记录、示例、任务调度地址或旧脚本推导后台地址。报告实际请求时引用本次请求证据，单独解析配置不能证明请求已发出。

先看 `next.knowledge_context`。`candidate` 仅初筛，不据此排除业务。理解需求时按[统一入口](../../docs/knowledge.md)在规则清单内分别写出场景、媒体、对象、动作和明确禁止项，歧义留空；`structured` 按场景复用。新证据可 `revise-context`，按影响核查原规则与用例，不能据此扩大授权。无匹配仍可自主设计，摘要不代替实际审阅。

新任务先查 `next.capability_context` 与[公共能力索引](../../docs/runtime/capability-index.md)，优先复用已验证能力，仅实现缺失差异，页面或接口变化先停用复验。回归按[审阅复用](../../docs/runtime/review-reuse.md)核验已有登记，复用 `reviewed_conclusions` 和经验证的参数化 flow；不要重放历史脚本。按[执行性能](../../docs/runtime/execution-performance.md)在同一授权批次复用会话，先核对依赖和共享资源，再按原门禁执行。独立工具批次用 `withToolBatch` 或 `--defer-reports` 加 `flush`；出错只恢复报告，不重放动作。

数据操作按[入口清单](../../docs/runtime/database-inventory.md)选择，不改变阶段门禁。只用本项目 `.env`，不调用外部数据库插件、裸驱动或历史脚本；授权或配置不足只阻塞依赖项，不自行换库或扩大权限。

- 设计及绑定：额外数据库预期须独立计算；需要时用[只读断言](../../docs/runtime/data-assertions.md)，不要用 SQL 写入代替用户动作。普通用例无需 Redis 健康检查。
- preparation：按[造数技能](../test-data/SKILL.md)核对有效母本、隔离和恢复依据；保留旧 fixture，补充样本走[统一数据会话](../../docs/runtime/agent-data.md)，仅回读写入库。未预期的缓存不作为就绪条件。
- run 与 diagnosis：按最终业务结果验收。只在授权内查必要字段及精确键；区分准备失败、提交未确认和断言不符，保留操作号、脱敏差异及清理回读证据。中断先按[恢复分流](../../docs/runtime/fixture-crash-recovery.md)核对，不能因超时重放写入或业务提交。

在实际项目根目录执行。若工作区只是外层试用目录，先进入包含package.json、tools和skills的子目录。

当 next 或 record 返回非空 `stage_agents`，按[阶段委托](../../docs/runtime/execution-agents.md)执行对应 argv。先交给配置的代理处理，主 Agent 复核草稿和缺口。用返回的 receipt_file 登记通过复核的产物。代理中断时核对现场，不自动重复造数。未配置委托的阶段按原指引处理。

用例准备和续跑按 [检查点规划](../../docs/runtime/check-planning.md) 执行。设计时将独立页面断言、业务提交、终态与恢复分别登记依赖，保留原编号。查看 next.check_plan，有已有样本时用 npm run agent -- plan-checks --workflow <workflow.json> --inventory <inventory.json> 匹配当前环境、身份、对象和日期。复核可执行部分，未验项放入 first_generation_review.deferred_checks，禁止因补充样本缺失跳过独立验证。仅按 eligible_case_ids 绑定，核对查询日期回显、页面就绪、角色和对象。失败先看 binding_hints 和现场，已提交动作不得重放。报告区分所选结果、原清单执行比例和未验项。

新任务先运行 `npm run code-assist -- status`。本地仓库已配置时，下面的init增加 `--with-code`，按[本地代码辅助测试](../../docs/runtime/code-assisted-testing.md)在knowledge之后完成code收集与审阅，再确定范围和规则。代码用于页面定位、接口链路、数据依赖及变更影响；源码路径从本地配置读取，报告留在本地任务目录，验收预期仍引用需求。明确要求代码辅助但配置缺失时，报告具体缺口；未要求且无配置可按原流程测试。

```powershell
npm run agent -- init --url "<需求链接>" --title "<需求短名>" --goal "<本次授权测试范围>"
npm run agent -- next --workflow <init返回的workflow路径>
```

按[产物目录](../../docs/runtime/output-layout.md)保存业务证据。工作流、规则和工具调用归入条目的 `01-需求文档/工作流资料/`；后续操作复用返回的条目和工作流路径，不按标题或旧目录寻找。读取结构化返回的status、stage、instruction、commands；argv是参数数组，不拼接为可执行shell文本。按当前阶段完成动作后登记真实产物，再调用next：

```powershell
npm run agent -- record --workflow <workflow.json> --stage evidence --file <实际文档证据.json>
```

新建或优化用例后，在生成与设计中主动按[生成后复核](../../docs/generation-review.md#生成后对照原文复核)先独立读来源再比对用例，补漏后复查受影响场景，登记最新完整清单、简短摘要和已复核的 `reviewed_revision`。以 `generation_review.ready` 和 `next` 为准，`design` 待办不是完成。只生成用例时 init 加 `--cases-only`，收到 `CASES_COMPLETE` 后交付，不绑定、不执行。

执行工作流v4在bound后登记preparation核验，在diagnosis及feedback后执行closeout；见[准备与完成门禁](../../docs/runtime/workflow-completion.md)。按[业务阶段覆盖](../../docs/business-coverage.md)明确业务类型；批创覆盖配置、提交、批次结果、媒体核验。每阶段关联实际步骤；资源可在既有授权内准备时先准备，无法补齐的前提明确记录阻塞。排除项精确引用用户指导，不自动扩大。字段、命令见[操作流程](../../docs/agent-workflow.md)，规则见[需求理解](../../docs/requirement-understanding.md)。next和record不替Agent决定业务语义或扩大授权。

读取 `next.skills`，从项目根目录按返回顺序加载各项 `path`。带 `when` 的项仅在条件适用时加载。空列表表示当前阶段直接按 `instruction` 和证据要求处理。用户补充可复用指导时，按[经验闭环 Skill](../test-experience-loop/SKILL.md)捕获；单独诊断既有 Run 时按[执行诊断 Skill](../test-run-diagnosis/SKILL.md)审阅证据。

阶段状态及门禁以当前命令返回为准。默认业务验收以用户流程触发后的最终记录为准，内部链路检查只用于用户明确要求的专项诊断。

Agent负责：阅读原型与正文、确认实际缺口、在正确页面观察控件、准备有授权的数据、审阅规则与断言、解释真实执行结果。阶段返回ANALYST_ACTION_REQUIRED时继续做明确的分析工作；只对缺失账号/数据/业务预期等依赖询问用户，不把所有明确规则重新要求确认。

v4完成diagnosis和feedback后仍需closeout，CLOSEOUT_REQUIRED或DELIVERY_PENDING均不能当作完成；只处理报告及回执，不重跑业务。COMPLETE仍需读取execution_outcome、business_counts、requirement_inventory_complete及delivery_status，分别说明测试结果、投递状态、剩余缺口及证据。旧版本不自动增加门禁，真实执行交付仍按[执行收尾与投递验收](../../docs/runtime/dingtalk-cli.md#执行收尾与投递验收)核对报告和清理。

本技能不包含模型客户端。`agent:smoke`与`agent:failure-smoke`只验证本地CLI/浏览器流程，不能声称已通过DeepSeek Harness客户端自主决策验收。
