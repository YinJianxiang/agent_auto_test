# Agent Auto Test

[统一知识检索与六类业务 Skill](docs/knowledge.md) · [可复用场景](docs/case-templates/README.md)。运行 `npm run knowledge -- index` 查看本机覆盖，`npm run knowledge -- search --query "快手管控"` 试查；无需联网、模型或向量库。

DSH 插件打包：运行 `npm run package:dsh` 或 `scripts/distribution/package.ps1`，生成可直接安装的 `.tgz` 包。安装与使用见 [DSH 插件说明](scripts/distribution/plugin/README.md)。独立工作目录包使用 `package.ps1 -Format workspace`。

新增[需求匹配、冒烟、全量与本人卡片确认流程](docs/runtime/acceptance-workflow.md)：`npm run acceptance -- help`。冒烟未全过即暂停，确认提单或拒绝后都结束本轮，不自动重测。

从本地 `output/index.html` 查看需求测试、专项测试、测试数据、需求分析和历史归档。需求测试按月归类，条目内分为需求文档、测试用例、执行记录和测试报告。用 CLI 返回路径继续；存储接口、迁移预演、备份校验及回滚见[产物目录说明](docs/runtime/output-layout.md)。

目录职责与新增文件放置规则见[仓库目录约定](docs/repository-layout.md)。

这是一个以 Playwright 为执行后端的任务级自动化测试框架。

每次生成或优化用例后，Agent 自动按[生成后复核](docs/generation-review.md#生成后对照原文复核)核对原文与用例，补漏、修正并复核受影响场景。只交付完整用例和摘要时，`init` 加 `--cases-only`，不执行测试。

[本地代码辅助测试](docs/runtime/code-assisted-testing.md)支持通过本地Git仓库定位页面、接口、数据依赖及变更影响。仓库路径配置保存在Git忽略的`.test-workbench/local/code-repositories.json`，不会写入知识库或发布包；新工作流使用`--with-code`启用审阅阶段。

框架级自动造数通过TestTask的`data_fixtures`配置多表数据、依赖和校验，普通执行器自动准备与清理；配置与异常恢复见[通用自动造数说明](docs/runtime/data-fixtures.md)。

框架各模块完成度、优化优先级和逐项验收状态见 [测试框架全景与优化跟踪表](docs/framework-optimization-tracker.md)。后续优化统一按表中的 OPT 编号更新进度。

Market 项目默认按需求规则生成待审核草稿。业务背景按[业务知识索引](docs/business-knowledge/README.md)查阅，验收预期以当前需求及已审阅规则为依据。

规则清单生成会核对原文位置和版本；业务执行要求逐规则绑定独立断言。标准报告分别展示执行结果、业务验证及计划/实际规则覆盖，使用方式见[需求规则与业务验证](docs/runtime/requirement-verification.md)。

## 核心对象

```text
宽松用例源 → TestTask → Run → case attempt → Playwright evidence
```

- **用例源**：JSON、YAML 或 Markdown；执行用例需要结构化 `actions`。
- **TestTask**：冻结用例 revision、选择范围、环境、actor 和能力授权。
- **Run**：记录 initial、exploratory 或 regression 执行。
- **Attempt**：记录每次真实执行、checkpoint、证据和结果。

## 快速开始

```powershell
npm install
npx playwright install chromium
npm test
```

生成一个可执行用例源：

```powershell
npm run --silent cases -- scaffold `
  --output cases/executable/example.json `
  --id EXAMPLE-001 `
  --title "首页检查" `
  --url / `
  --expect-selector body `
  --expect-text Demo
```

验证和计算 revision：

```powershell
npm run --silent cases -- validate cases/executable/example.json
npm run --silent cases -- hash cases/executable/example.json
```

创建 TestTask 和 Run。以下占位符分别替换为 `tasks create`、`runs create` 返回的文件路径，路径中有空格时保留引号：

```powershell
npm run --silent tasks -- create --file docs/examples/playwright-demo-test-task.yaml
npm run --silent runs -- create `
  --task "<task.yaml>" `
  --kind initial
```

执行前检查：

```powershell
npm run --silent execute -- --run "<run.yaml>" --dry-run
```

真实执行：

```powershell
npm run --silent execute -- --run "<run.yaml>"
```

详细说明见 `docs/runtime/playwright-framework.md`。

标准执行会同时导出 Allure 结果；多 Run 的需求汇总可附结构化业务判定，显示部分通过与未执行原因。使用方式见[Allure 可视化报告](docs/runtime/allure-reports.md)。
## 接入 TAPD 与飞书分析

框架内置 TAPD 需求分析与飞书通知能力：

- `tools/integrations/tapd.js`：解析 TAPD Story URL，通过 TAPD OpenAPI 读取需求，支持 `TAPD_ACCESS_TOKEN` 或用户名密码，保留 HTML 描述中的图片为 Markdown。
- `tools/integrations/feishu.js`：通过飞书 tenant access token 和 IM API 发送文本结果。
- `tools/requirement-analysis.js`：在本项目内从 TAPD 需求提取测试范围，并生成待完善的测试用例草稿。

### 从 TAPD 分析需求并通知飞书

```powershell
# 需要先在 .env 中配置 TAPD_ACCESS_TOKEN（或 TAPD_API_USER/TAPD_API_PASSWORD）
npm run --silent requirements -- analyze `
  --tapd-url "https://www.tapd.cn/<workspace>/stories/view/<story_id>" `
  --output "<本次条目路径>/01-需求文档/工作流资料/tapd-analysis.yaml" `
  --notify-feishu
```

`--notify-feishu` 需要配置 `FEISHU_APP_ID`、`FEISHU_APP_SECRET`、`FEISHU_RECEIVE_ID` 和 `FEISHU_RECEIVE_ID_TYPE`。不会把密码、Cookie、Token 写入分析产物；输出中的凭据字段会被框架统一脱敏。

### 本地需求分析

需求分析由本项目直接执行，无需启动额外分析服务。

分析结果中的 `draft_case` 是**草稿**，不会直接执行。因为 TAPD 需求通常不包含可靠的 Playwright selector、登录态和测试数据，必须补齐 `actions` 后，再按现有流程创建 TestTask、dry-run 并执行。

### 执行结果通知飞书

```powershell
npm run --silent execute -- --run "<run.yaml>" --notify-feishu
```

这会在 Playwright Run 完成后发送用例级 PASS/FAIL/ERROR 汇总。未传 `--notify-feishu` 时不会产生外部调用。

> TAPD 和飞书主链路分别使用 TAPD OpenAPI、飞书官方 HTTP API。`npm run requirements -- fetch --url "<TAPD或钉钉链接>" --title "<需求短名>"` 使用本项目内置读取器；TAPD 正文关联的钉钉链接会自动展开。钉钉通过已安装并登录的 DWS CLI 读取，可用 `DINGTALK_CLI_PROFILE` 固定组织与账号，无需 MCP 地址。报告投递配置见 [钉钉 CLI 接入](docs/runtime/dingtalk-cli.md)。`analyze --tapd-url` 仍是原有 TAPD 分析入口，不自动展开外链；需要关联正文时先用 `fetch`。读取技能随发布包提供于 `skills/requirement-document/SKILL.md`，图片链接需另行查看。

`fetch --output` 会下载图片及支持的附件，生成来源文档、行号、哈希和待审阅清单。正文是否完整与 `analysis_readiness` 分开记录；下载图片不等于已完成视觉理解。关联文档递归去重并检查数量/深度上限，服务截断和分页标记会保留为证据缺口。可使用 `--previous <旧快照.json>` 比较需求正文变化。详细处理步骤见项目内读取技能。

正式用例生成使用[结构化规则流程](docs/requirement-understanding.md)：`requirements rules-init`建立待Agent理解的来源与规则清单，`rules-check`检查范围、来源和确认版本，`cases bind`在绑定动作前校验已审阅规则与独立断言。关键词分析输出只作为候选方向。新流程显式启用`understanding_version: 1`，既有用例和通用执行框架保持兼容。

DeepSeek Harness等Agent可从`npm run agent -- help`及[Agent操作流程](docs/agent-workflow.md)开始。阶段指引返回真实证据对应的下一步、缺口及命令，不另接模型。CLI与浏览器自检同客户端自主决策验收分开，不把流程完成或dry-run成功当作业务验收通过。

## 数据库、API 与网络 Mock Action

当前执行器已支持：

- `db-query`：MySQL 只读查询和结果断言，需要 `db-read`。
- `db-write`（兼容 `db-execute`、`database-write`、`sql-execute`）：执行受控 DML，需要环境 `database_mode: read-write`，并在 TestTask 中显式授权 `direct-db-write`。
- `api-request`：复用 Playwright actor 会话调用 HTTP API；写请求需要 `api-write`。
- `mock-response`：通过 Playwright route Mock 页面网络响应，需要 `frontend-mock`。
- `${ENV:NAME}` / `${RESULT:name.path}`：在 Action 之间引用环境变量和前序结果。

数据库写入不再是全局硬禁止，但采用双重授权：环境必须开启 `read-write`，任务也必须声明 `direct-db-write`。执行器只接受单条 `INSERT`、`UPDATE`、`DELETE` 或 `REPLACE`；DDL、多语句和未显式放行的全表更新/删除仍会拒绝。

完整配置和示例见 `docs/runtime/extended-actions.md` 与 `docs/examples/extended-actions.json`。
