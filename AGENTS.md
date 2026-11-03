# 项目能力入口

用户要求“匹配需求、先冒烟再全量、失败后本人卡片确认提单或拒绝并结束”时，先读`skills/acceptance-workflow/SKILL.md`。准备阶段复用下述规则与证据流程，新入口不做影响范围分析。确认与拒绝均结束本轮，不自动重测。

业务测试产物统一进入 `output/`，命名、历史迁移和逐用例留痕遵循 `docs/runtime/output-layout.md`。新业务工作流使用自动路径入口，后续命令采用返回路径；`.test-workbench/` 保留本机配置和框架内部状态。

准备业务测试数据时先读 `skills/test-data/SKILL.md`，从 `docs/test-data/README.md` 按模块选择配方，再引用业务知识；执行共用现有fixture工具，实际账号、参数与证据留在本地任务目录。

业务造数默认直接写当前环境明确配置的测试数据库，只回读写入库确认保存。准备流程不增加ADB写入、同步等待、读取端或执行器映射校验；最终记录缺失就报告实际结果。只有用户明确要求专项诊断时另行检查内部链路。规则仍通过用户操作创建，任务及动作记录由业务触发产生。

测试任务先用`npm run code-assist -- status`检查本地源码配置；已配置时新建工作流加`--with-code`，按`docs/runtime/code-assisted-testing.md`收集并审阅代码辅助证据。代码路径配置保存在本地`.test-workbench/`，源码审阅证据保存在本地`output/`对应需求目录，知识库只保留脱敏可复用方法。

测试默认按黑盒流程：准备数据、通过用户流程配置规则、触发、核对最终记录中的目标对象。读库映射、队列和内部命中集合用于失败后可选诊断，不作为默认前置或验收项。准备数据先读`docs/runtime/business-like-test-data.md`，保留有效隔离账号、同类型母本、业务ID和必要关联检查。实例按`docs/experience-workflow.md`保存在本地，不进入知识库或经验库。

收到用户纠正、明确业务口径或可复用测试指导时，按`docs/experience-workflow.md`将脱敏原话及适用范围捕获为经验候选。新测试流程强制登记经验检索审阅、用例采用关系和执行后反馈。

接到“测试需求、继续执行、分析测试失败”等任务时，先读`skills/agent-workflow/SKILL.md`，通过`npm run agent -- init/next`取得阶段指引。按真实证据登记推进，不从关键词或页面存在控件推定已确认规则。仅获取文档时使用下面的需求读取入口。

需要读取 TAPD 或钉钉文档时，阅读本项目 `skills/requirement-document/SKILL.md`，使用 `npm run requirements -- fetch`。本项目已包含读取器及 DWS CLI 适配，使用当前项目`.env`和 DWS 登录态，无需调用其他项目的读取脚本。测试报告的钉钉收件人仅从`.env`配置，见`docs/runtime/dingtalk-cli.md`。

读取后检查 `analysis_readiness`、`review_items`、来源片段和资产清单，实际查看原型图及解析附件，再整理需求规则。正文读取成功不代表图文已审阅或用例已确认。

从需求生成用例时先按`docs/generation-review.md`读取业务知识、划分等价类并选择边界与必要组合，使用版本2记录样本选择及复核；经验无匹配不代表业务知识已读。正式用例按`docs/requirement-understanding.md`建立结构化规则清单，使用rules-init/rules-check及cases bind。范围、预期或确认未完成的项只生成无动作测试方向；明确规则由Agent审阅，实际歧义才请求业务确认。

打包入口为 `scripts/distribution/package.ps1`；发布包包含读取技能、配置示例和文档自检，不包含凭证或运行证据。测试执行框架与需求读取层保持分离。
