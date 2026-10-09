# Playwright 自动化测试框架

本目录实现了一个最小可运行的任务级测试编排框架：

```text
用例源 → TestTask → Run → case attempt → Playwright → evidence/result
```

## 1. 安装

```powershell
npm install
npx playwright install chromium
```

如果当前机器已经安装了 Chromium，也可以通过 `PLAYWRIGHT_EXECUTABLE_PATH` 或 Playwright 默认浏览器运行。

## 2. 用例格式

执行器使用结构化 `actions`，避免把自然语言步骤误当成可执行命令：

```json
{
  "case_id": "demo_home_title",
  "title": "验证首页标题",
  "steps": ["打开首页", "检查标题"],
  "expected": "页面标题包含 Demo",
  "actions": [
    { "action": "goto", "url": "/" },
    { "action": "expect-text", "selector": "body", "text": "Demo" }
  ]
}
```

支持的 Playwright 动作：

- `goto`
- `click`
- `fill`
- `press`
- `select-option`
- `check`
- `uncheck`
- `wait`
- `expect-visible`
- `expect-text`
- `expect-url`
- `screenshot`

`click`、`fill`、`press`、`select-option`、`check`、`uncheck` 默认需要 `ui-write` 授权。

## 3. 创建任务

先为用例源计算 SHA-256：

```powershell
node -e "const fs=require('fs');const c=require('crypto');console.log('sha256:'+c.createHash('sha256').update(fs.readFileSync('cases/executable/playwright-demo.json')).digest('hex'))"
```

把结果替换到 `docs/examples/playwright-demo-test-task.yaml` 的 `case_source.revision`，然后执行：

```powershell
npm run --silent tasks -- validate docs/examples/playwright-demo-test-task.yaml
npm run --silent tasks -- create --file docs/examples/playwright-demo-test-task.yaml
```

## 4. 创建和执行 Run

```powershell
npm run --silent runs -- create `
  --task .test-workbench/tasks/TEST-TASK-PLAYWRIGHT-DEMO/task.yaml `
  --kind initial
```

先 dry-run：

```powershell
npm run --silent execute -- `
  --run .test-workbench/runs/RUN-.../run.yaml `
  --dry-run
```

真实执行：

```powershell
npm run --silent execute -- `
  --run .test-workbench/runs/RUN-.../run.yaml
```

默认使用 `environments/test-210.json` 中的 `baseURL`，也可以覆盖：

```powershell
npm run --silent execute -- `
  --run .test-workbench/runs/RUN-.../run.yaml `
  --base-url http://localhost:3000
```

截图和证据写入：

```text
.test-workbench/evidence/<run-id>/<case-id>/<attempt-id>.png
```

## 5. 中断和回归

执行状态保存在 Run 文件中，包含：

- `test_task_revision`
- `case_source_revision`
- `cursor`
- `checkpoint`
- `attempts[]`
- `evidence`
- `defect_refs`

可使用 CLI 管理：

```powershell
npm run --silent runs -- list --status resumable
npm run --silent runs -- interrupt --run <run.yaml> --reason "浏览器被关闭"
npm run --silent runs -- validate <run.yaml>
```

回归必须创建新 Run：

```powershell
npm run --silent runs -- create `
  --task .test-workbench/tasks/TEST-TASK-PLAYWRIGHT-DEMO/task.yaml `
  --kind regression `
  --parent-run-id RUN-OLD
```

旧 Run 和旧 attempt 不会被覆盖。

## 安全边界

- Run、Task 和 evidence 不保存密码、Cookie、Token 或验证码。
- 数据库写入需要环境设置 `database_mode: read-write`，同时由 TestTask 显式授权 `direct-db-write`；两者缺一不可。
- 数据库查询需要 TestTask 授权 `db-read`，并经过 SQL 只读检查。
- 数据库写入只允许单条 DML，DDL、多语句和默认情况下的无 `WHERE` 更新/删除会被拒绝。
- API 写请求需要 `api-write`；网络 Mock 需要 `frontend-mock`。
- 未在 TestTask `execution_policy.allowed` 中声明的能力会被拒绝。
- 默认只读；UI 写入动作需要 `ui-write`。
- `.test-workbench/`、`.auth/` 和 Playwright 临时目录被忽略。
- 不支持把自然语言步骤直接执行成任意代码。

