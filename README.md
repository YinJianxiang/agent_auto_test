# Agent Auto Test

这是一个以 Playwright 为执行后端的任务级自动化测试框架。

框架级自动造数通过TestTask的`data_fixtures`配置多表数据、依赖和校验，普通执行器自动准备与清理；配置与异常恢复见[通用自动造数说明](docs/runtime/data-fixtures.md)。

框架各模块完成度、优化优先级和逐项验收状态见 [测试框架全景与优化跟踪表](docs/framework-optimization-tracker.md)。后续优化统一按表中的 OPT 编号更新进度。

Market项目现默认使用业务知识计划模式，实际读取 `market/.harness` 注册的深度知识正文；接入路径、草稿审核和使用方式见 [Market深度知识库接入说明](docs/market-deep-knowledge-integration.md)。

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

创建 TestTask 和 Run：

```powershell
npm run --silent tasks -- create --file docs/examples/playwright-demo-test-task.yaml
npm run --silent runs -- create `
  --task .test-workbench/tasks/TEST-TASK-PLAYWRIGHT-DEMO/task.yaml `
  --kind initial
```

执行前检查：

```powershell
npm run --silent execute -- --run <run.yaml> --dry-run
```

真实执行：

```powershell
npm run --silent execute -- --run <run.yaml>
```

详细说明见 `docs/runtime/playwright-framework.md`。
## 接入 TAPD 与飞书分析

框架已提供与 `D:\Project\change_analyze` 对齐的两个适配器：

- `tools/integrations/tapd.js`：解析 TAPD Story URL，通过 TAPD OpenAPI 读取需求，支持 `TAPD_ACCESS_TOKEN` 或用户名密码，保留 HTML 描述中的图片为 Markdown。
- `tools/integrations/feishu.js`：通过飞书 tenant access token 和 IM API 发送文本结果。
- `tools/requirement-analysis.js`：将 TAPD 需求转换为分析输入；若配置 `CHANGE_ANALYZE_URL`，会调用 `change_analyze` 的 `/analyze` 服务，否则使用安全的确定性兜底分析。

### 从 TAPD 分析需求并通知飞书

```powershell
# 需要先在 .env 中配置 TAPD_ACCESS_TOKEN（或 TAPD_API_USER/TAPD_API_PASSWORD）
npm run --silent requirements -- analyze `
  --tapd-url "https://www.tapd.cn/<workspace>/stories/view/<story_id>" `
  --output .test-workbench/requirements/tapd-analysis.yaml `
  --notify-feishu
```

`--notify-feishu` 需要配置 `FEISHU_APP_ID`、`FEISHU_APP_SECRET`、`FEISHU_RECEIVE_ID` 和 `FEISHU_RECEIVE_ID_TYPE`。不会把密码、Cookie、Token 写入分析产物；输出中的凭据字段会被框架统一脱敏。

### 与 change_analyze 联动

启动 `change_analyze` 的 LLM 服务后，将其 `/analyze` 地址放在 `CHANGE_ANALYZE_URL`（默认 `http://127.0.0.1:8081/analyze`）。适配器提交的是“需求-only”分析输入，不伪造 Git diff：仓库字段为空，分析模式为 `requirement-to-playwright-test-scope`。

分析结果中的 `draft_case` 是**草稿**，不会直接执行。因为 TAPD 需求通常不包含可靠的 Playwright selector、登录态和测试数据，必须补齐 `actions` 后，再按现有流程创建 TestTask、dry-run 并执行。

### 执行结果通知飞书

```powershell
npm run --silent execute -- --run .test-workbench/runs/<RUN-ID>/run.yaml --notify-feishu
```

这会在 Playwright Run 完成后发送用例级 PASS/FAIL/ERROR 汇总。未传 `--notify-feishu` 时不会产生外部调用。

> 当前不需要额外 MCP。`change_analyze` 中的 MCP 只服务于嵌套钉钉文档读取；TAPD 和飞书主链路分别使用 TAPD OpenAPI、飞书官方 HTTP API。后续若要自动读取 TAPD 描述中的钉钉文档，再单独接入 `DINGTALK_DOC_BRIDGE_URL`/MCP Bridge。

## 数据库、API 与网络 Mock Action

当前执行器已支持：

- `db-query`：MySQL 只读查询和结果断言，需要 `db-read`。
- `db-write`（兼容 `db-execute`、`database-write`、`sql-execute`）：执行受控 DML，需要环境 `database_mode: read-write`，并在 TestTask 中显式授权 `direct-db-write`。
- `api-request`：复用 Playwright actor 会话调用 HTTP API；写请求需要 `api-write`。
- `mock-response`：通过 Playwright route Mock 页面网络响应，需要 `frontend-mock`。
- `${ENV:NAME}` / `${RESULT:name.path}`：在 Action 之间引用环境变量和前序结果。

数据库写入不再是全局硬禁止，但采用双重授权：环境必须开启 `read-write`，任务也必须声明 `direct-db-write`。执行器只接受单条 `INSERT`、`UPDATE`、`DELETE` 或 `REPLACE`；DDL、多语句和未显式放行的全表更新/删除仍会拒绝。

完整配置和示例见 `docs/runtime/extended-actions.md` 与 `docs/examples/extended-actions.json`。
