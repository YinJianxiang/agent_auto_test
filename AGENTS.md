# 项目能力入口

新任务先检查 `next.capability_context`，或按 [公共能力索引](docs/runtime/capability-index.md) 检索。已验证能力满足需求时参数化复用，不重复编写临时脚本；不足时只补差异。只从成功且可追溯的证据提取操作形状，不执行旧脚本、不复用历史业务 ID、地址或凭证。页面、接口或规则变化先停用，审阅变更并隔离测试后再启用。能力命中不是本轮授权。头条项目筛选参考[执行约定](docs/runtime/tt-control.md)。

按[统一知识入口](docs/knowledge.md)复用 `next.knowledge_context` 和任务包 `reviewed_conclusions`。关键词只召回候选；当前 Agent 读原文时在规则清单 `business_context.scenarios` 区分媒体、业务线、动作、否定和不确定项。按场景选用或补充测试方法，缺 Skill 也可设计。命中不是授权、规则确认或实际已读；新证据按影响修正，不重放、不凑模板。

浏览器自动化统一使用无头模式，包括临时观察、后台登录和媒体核验。禁止弹出浏览器窗口或抢占桌面焦点。需要人工验证时报告阻塞，不自动切换为有头模式。

智投测试先执行 `npm run market:session` 验证当前项目 `.env` 的 `MARKET_ADMIN_BASE_URL`、后台登录和智投业务菜单。临时观察脚本使用 `tools/market-session.js` 的 `internal(browser)`，从后台实际入口进入。旧脚本、快照和历史登录文件里的地址不能用于选择环境。使用当前配置账号的任务指定 `environment_ref: market-admin-test` 和 `actors.primary.account_profile: market-admin-env`。指定其他身份时使用对应会话。登录或网络错误按实际阶段报告，禁止重放已提交的业务动作。

用户要求“匹配需求、先冒烟再全量、失败后本人卡片确认提单或拒绝并结束”时，先读`skills/acceptance-workflow/SKILL.md`。准备阶段复用下述规则与证据流程，新入口不做影响范围分析。确认与拒绝均结束本轮，不自动重测。

业务产物按 `docs/runtime/output-layout.md` 的 output v2 分类，入口为 `output/index.html`。从 CLI 返回路径继续，不按标题或 Run ID 拼目录；脚本用 `store.requirement` 定位条目、`store.area` 定位区域，工作流资料在 `01-需求文档/工作流资料/`。需求准备数据随条目保存，独立造数归入 `data` 分类。`.test-workbench/` 保留本机状态、计划与备份；历史迁移先预演并核对计划，未经授权不执行迁移或回滚。

准备业务测试数据时先读 `skills/test-data/SKILL.md`，从 `docs/test-data/README.md` 按模块选择配方。MySQL、Redis 按需用 `npm run data -- …` 或 `tools/data/session.js`；入口与兼容边界见 `docs/runtime/database-inventory.md`。保留既有 Run fixture；新用例需额外只读核验时用 `assert-data`。只使用本项目 `.env`，不直连驱动、不借用其他工程、MCP 或历史临时脚本。缺配置或授权时报告阻塞，不自行扩权。

默认只在授权测试写入库造数、回读，不写 ADB、不等待同步、不增加读端或 Redis 前置。规则走用户流程，任务和动作记录由业务生成；仅在缓存为验收对象或明确授权诊断时查精确键，不写预期值。清理只限本轮所有且可核实的对象，保留操作号和脱敏结果；提交不明或清理中断先按 `docs/runtime/fixture-crash-recovery.md` 核对，禁止重放。

测试任务先用`npm run code-assist -- status`检查本地源码配置；已配置时新建工作流加`--with-code`，按`docs/runtime/code-assisted-testing.md`收集并审阅代码辅助证据。代码路径配置保存在本地`.test-workbench/`，源码审阅证据保存在本地`output/`对应需求目录，知识库只保留脱敏可复用方法。

测试默认按黑盒流程：准备数据、通过用户流程配置规则、触发、核对最终记录中的目标对象。读库映射、队列和内部命中集合用于失败后可选诊断，不作为默认前置或验收项。准备数据先读`docs/runtime/business-like-test-data.md`，保留有效隔离账号、同类型母本、业务ID和必要关联检查。实例按`docs/experience-workflow.md`保存在本地，不进入知识库或经验库。

管控测试仅在验证具体动作实际生效时，才需要该动作对应的真实测试对象及必要数据。页面配置、筛选命中和指定规则实际触发均可使用隔离模拟数据。可复制历史母本，仅保留被测流程必需的关联，不要求真实投放、真实消耗或媒体动作回执。核对系统实际返回或记录的命中项目，避免对外发送通知或改动真实投放。

收到用户纠正、明确业务口径或可复用测试指导时，按`docs/experience-workflow.md`将脱敏原话及适用范围捕获为经验候选。新测试流程强制登记经验检索审阅、用例采用关系和执行后反馈。

接到“测试需求、继续执行、分析测试失败”等任务时，先读`skills/agent-workflow/SKILL.md`，通过`npm run agent -- init/next`取得阶段指引。按真实证据登记推进，不从关键词或页面存在控件推定已确认规则。仅获取文档时使用下面的需求读取入口。

需要读取 TAPD 或钉钉文档时，阅读本项目 `skills/requirement-document/SKILL.md`，使用 `npm run requirements -- fetch`。本项目已包含读取器及 DWS CLI 适配，使用当前项目`.env`和 DWS 登录态，无需调用其他项目的读取脚本。测试报告的钉钉收件人仅从`.env`配置，见`docs/runtime/dingtalk-cli.md`。

读取后检查 `analysis_readiness`、`review_items`、来源片段和资产清单，实际查看原型图及解析附件，再整理需求规则。正文读取成功不代表图文已审阅或用例已确认。

真实执行、分批执行及回归结束后，按`docs/runtime/dingtalk-cli.md`的“执行收尾与投递验收”核对报告与钉钉回执，再交付结果。

每次生成或优化用例后，主动按[生成后复核](docs/generation-review.md#生成后对照原文复核)先独立读原文再比对，补漏、修正并复核受影响场景，交付完整清单及简短摘要。只生成用例时 init 加 `--cases-only`，不绑定、不执行。

执行工作流v4的准备核验、分项诊断和收尾门禁见`docs/runtime/workflow-completion.md`；按next完成preparation及closeout，未收尾不作为执行工作流完成。

从需求生成用例时先按`docs/generation-review.md`读取业务知识、划分等价类并选择边界与必要组合，使用版本2记录样本选择及复核；经验无匹配不代表业务知识已读。正式用例按`docs/requirement-understanding.md`建立结构化规则清单，使用rules-init/rules-check及cases bind。范围、预期或确认未完成的项只生成无动作测试方向；明确规则由Agent审阅，实际歧义才请求业务确认。

打包入口为 `scripts/distribution/package.ps1`；发布包包含读取技能、配置示例和文档自检，不包含凭证或运行证据。测试执行框架与需求读取层保持分离。

优化已有需求的用例时，按 `docs/generation-review.md` 的「优化已有用例」在最新完整基线上补充，保留原编号并交付统一清单。
