# Agent Auto Test — Windows 试用包

需求匹配、先冒烟再全量、失败后本人钉钉卡片确认：`npm run acceptance -- help`，见 `docs/runtime/acceptance-workflow.md`。该入口的TAPD适配另需Python 3（仅标准库），卡片需要已安装并登录的DWS CLI。

从 `output/index.html` 查看分类条目。需求测试按月份归类，工作流资料放在条目的 `01-需求文档/工作流资料/`，报告入口在 `04-测试报告/index.html`。沿用 CLI 返回路径；目录接口、迁移预演、备份校验和回滚见[本地产物说明](docs/runtime/output-layout.md)。

独立部署的测试引擎，通过 CLI 接入 DeepSeek Harness 或其他能够执行本地命令的 Agent。

Agent测试入口为`skills/agent-workflow/SKILL.md`及`npm run agent -- help`。用`init/next/record`读取阶段状态和登记实际产物，用`preflight/execute`委托原有执行器；详细流程见`docs/agent-workflow.md`。`agent:smoke`和`agent:failure-smoke`只验证本地CLI与浏览器链路，不代表DeepSeek客户端的自主决策已验收。

每次生成或优化用例后，Agent 自动按[生成后复核](docs/generation-review.md#生成后对照原文复核)核对原文与用例，补漏、修正并复核受影响场景。只交付完整用例和摘要时，`init` 加 `--cases-only`，不执行测试。

## 快速开始

1. 安装 Node.js 24 或更高版本，将本包解压到可写目录。
2. 双击 setup.cmd，联网安装 npm 依赖和 Chromium。
3. 在 DeepSeek Harness 中将解压后的目录设为工作区。
4. 按 DEEPSEEK-QUICKSTART.md 发起验证。

也可以在工作区终端执行：

```powershell
.\setup.cmd
.\harness.cmd doctor
.\harness.cmd demo:dry-run
.\harness.cmd demo
```

演示只启动临时的 127.0.0.1 HTTP 服务并检查标题，不访问真实业务系统。每次创建独立 TestTask、Run 和截图，输出报告路径；失败返回非零退出码。dry-run 只验证执行条件。

## 本地知识与场景模板

运行 `npm run knowledge -- search --query "快手管控"` 试查，`npm run knowledge -- validate` 查看资料问题。`doctor` 只核对安装资源，不确认业务口径。按[知识入口](docs/knowledge.md)阅读命中来源，并从[场景模板](docs/case-templates/README.md)选取适用方法。包内提供管控、批创、看板、素材、资产和 AI 六类技能及配套参考资料，未打包开发者历史用例、经验库、登录态或执行证据。

## 读取 TAPD 和钉钉需求文档

在本包 `.env` 配置 `TAPD_ACCESS_TOKEN`（或 TAPD API 用户和密码）；钉钉需要安装 DWS 并登录，可配置 `DINGTALK_CLI_PROFILE` 固定组织账号。测试报告投递的收件人通过 `.env` 配置，见 [钉钉 CLI 接入](docs/runtime/dingtalk-cli.md)。

```powershell
npm run requirements -- fetch --url "https://alidocs.dingtalk.com/i/nodes/<nodeId>" --title "<文档短名>"
npm run requirements -- fetch --url "<TAPD Story链接>" --title "<需求短名>"
npm run requirements:smoke
```

TAPD 正文中的钉钉文档链接会自动读取并分别保留来源。成功返回 `READY_FOR_CODEX`（退出码0），正文截断或关联文档读取失败返回 `PARTIAL`（1），无可用正文为 `FAILED`、不支持的链接为 `UNSUPPORTED`（2）。图片需另外查看，不以正文成功代替图文完整验收。

需求读取器和技能说明均在本包内；钉钉调用已安装的 DWS CLI。`requirements:smoke` 仅运行离线 CLI 夹具；实际访问需网络、DWS 登录及文档权限。旧 MCP/Bridge 配置不再使用。

Agent 入口为 `AGENTS.md` 和 `skills/requirement-document/SKILL.md`，即使客户端不自动加载 Skill，也可按 README 直接运行 CLI。

默认在条目的需求文档区创建版本化快照，图片和支持的附件下载到快照旁的 `document.json.assets/`。通过返回的 `review_entry` 核对 SHA256、来源行号和待审阅清单。显式 `--output` 可用于隔离自测。正文状态和 `analysis_readiness` 分开：正文成功不等于图片已查看、附件已解析或规则已确认。关联文档递归去重，达到数量/深度上限和服务截断标记均计部分读取。`--previous <快照.json>` 可比较正文变化，图片链接签名刷新不算需求变更。附件仅下载为可验证文件，复杂Office/PDF解析和视觉理解由后续Agent完成；无法处理时保留待审阅项。

## 数据库工具（可选）

在解压的引擎根目录运行 `npm run --silent data -- --help` 查看命令。先读[数据库工具清单](docs/runtime/database-inventory.md)、[按需接入](docs/runtime/agent-data.md)和[用例断言](docs/runtime/data-assertions.md)。需要数据库时再将 `.env.example` 复制为本地 `.env`，只配置所用测试连接；不复制原项目配置、审计或运行证据。两种数据库默认禁写。普通 Web 用例不要求配置 Redis。`doctor` 只检查本地依赖、文件和浏览器，不探测数据库。`npm run data -- health mysql` / `health redis` 会连接已配置的服务，只在授权后按需调用。

## 配置业务系统

代码辅助测试见`docs/runtime/code-assisted-testing.md`：将空路径示例复制到本地`.test-workbench/local/code-repositories.json`并填写仓库路径，使用`npm run code-assist -- status`检查，再以`agent init --with-code`启用code阶段。发布包不包含本机仓库路径或代码证据。

正式用例设计先按`docs/requirement-understanding.md`建立规则清单。`requirements rules-init`冻结需求来源，当前Agent填写语义规则，再用`requirements rules-check`检查；`cases bind`核对范围、版本、确认和断言后才输出绑定用例。`npm run requirements:rules-smoke`运行本地合成规则示例，并验证错误页面绑定会被拒绝，不执行真实业务。

在 projects/ 增加自己的项目目录，修改 test-workbench.yaml 的 project_config，在 environments/ 增加环境配置，再创建结构化用例和 TestTask。

```text
npm run cases -- scaffold --output cases/executable/example.json --id EXAMPLE-001 --title Example --url / --expect-selector h1 --expect-text Example
npm run cases -- hash cases/executable/example.json
npm run tasks -- create --file "<任务定义路径>"
npm run runs -- create --task "<创建任务返回的 task.yaml 路径>" --kind initial
npm run execute -- --run "<创建轮次返回的 run.yaml 路径>" --dry-run
npm run execute -- --run "<创建轮次返回的 run.yaml 路径>"
```

示例任务格式见 distribution/demo.cjs，revision 通过文件 SHA256 计算。默认项目 systems/runtime 为空；系统导航等能力需要补充项目配置。需求理解、定位器和预期数据由外部 Agent 与使用方提供。

账号、登录态和集成凭证由使用方配置。不要分享 .env、.auth/ 或 .test-workbench/。数据库默认只读，写操作还需任务显式授权。

## 已知依赖问题

当前 npm audit 检测到现有 xlsx 0.18.5 的高危记录（原型污染及 ReDoS），当前 npm 依赖没有自动修复。解决依赖问题前，Excel 输入仅用于可信文件。本地标题演示不读取 Excel。

## 版本与限制

本包不包含 Node.js、Chromium、模型客户端、模型账号或 DWS CLI，首次安装需要网络。首版验证 Windows 单用户 CLI 和本地演示；真实项目、企业代理及 DeepSeek 内工具授权需要现场验证。

升级请解压到新目录，迁移自己的配置并保留原运行证据。release-manifest.json 提供打包文件校验值。

发布采用文件白名单，不包含原仓库业务配置、业务用例、凭证、快照和历史报告。通用源码仍可能包含业务命名或默认回退，正式公开发布前还需审查源码与依赖许可证；本版用于受控试用。
