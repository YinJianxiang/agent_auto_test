# Harness 架构梳理与优化建议

> 分析日期：2026-09-22  
> 分析范围：`D:\Project\agent-auto-test` 当前工作区快照  
> 验证结果：`npm test` 共 34 个测试，34 个通过

## 1. 结论摘要

当前 Harness 已经具备从“需求分析”到“测试执行”和“证据产出”的完整骨架：

```text
需求来源 → 系统路由 → 覆盖规划 → 用例生成 → TestTask → Run → Attempt → Playwright Evidence
```

当前最重要的问题不是继续增加更多 Action，而是强化以下几方面：

1. **Run 状态的一致性与并发安全**：当前以 YAML 全量覆盖的方式保存运行状态，缺少真正的 CAS、锁和事件日志。
2. **执行恢复闭环**：已经有 checkpoint 和 `reconcile_required`，但执行器还不能基于 cursor 真正恢复到中断位置。
3. **Action Registry 化**：Action 的支持列表、能力计算、参数校验和实际执行逻辑分散在多个文件中。
4. **项目适配层隔离**：`business-actions.js` 和 `source-intelligence.js` 仍然包含较多 Market/Dasheng 特定规则。
5. **安全边界**：`goto` 和 `api-request` 需要增加目标地址 allowlist，避免用例来源不完全可信时产生 SSRF 或凭证外泄。

---

## 2. 当前架构总览

```mermaid
flowchart TD
    A["需求来源<br/>TAPD / Markdown / JSON / YAML"] --> B["需求分析与系统路由"]
    B --> C["覆盖规划"]
    C --> D["用例生成"]
    D --> E["Case Source"]
    E --> F["TestTask"]
    F --> G["Run"]
    G --> H["Playwright Runner"]
    H --> I["Action Contract"]
    H --> J["Browser / API / DB / Mock / File"]
    H --> K["Checkpoint / Attempt"]
    K --> L["Evidence / Report / Feishu"]

    M["Source Intelligence"] --> N["Business Knowledge"]
    O["Browser Evidence"] --> N
    N --> D

    P["Project Catalog"] --> B
    P --> H
    P --> N
```

### 2.1 代码层次

| 层次 | 主要职责 | 主要代码位置 |
|---|---|---|
| 需求接入 | TAPD 获取、需求读取、可选外部分析 | `D:\Project\agent-auto-test\tools\integrations\tapd.js`、`D:\Project\agent-auto-test\tools\requirement-analysis.js` |
| 系统路由 | 判断需求属于哪个系统、是否跨系统 | `D:\Project\agent-auto-test\tools\system-routing.js` |
| 项目配置 | 加载系统目录、运行时地址、页面信息 | `D:\Project\agent-auto-test\tools\project-config.js`、`D:\Project\agent-auto-test\projects\market-system\system-catalog.yaml` |
| 覆盖规划 | 将需求拆解为通用覆盖维度和原子测试点 | `D:\Project\agent-auto-test\core\coverage-planner.js` |
| 用例生成 | 普通用例、原子覆盖计划、知识驱动用例 | `D:\Project\agent-auto-test\tools\case-generator.js`、`D:\Project\agent-auto-test\tools\knowledge-case-planner.js` |
| 用例源 | 读取 JSON、YAML、Markdown 用例 | `D:\Project\agent-auto-test\tools\case-source.js` |
| TestTask | 固化用例源 revision、actor、权限和执行策略 | `D:\Project\agent-auto-test\tools\test-task-state.js` |
| Run | 记录一次运行、Attempt、Checkpoint、结果 | `D:\Project\agent-auto-test\tools\run-state.js` |
| 执行器 | 执行浏览器、API、DB、Mock、下载和文件断言 | `D:\Project\agent-auto-test\tools\playwright-runner.js` |
| Action 契约 | 支持 Action、能力映射、参数校验 | `D:\Project\agent-auto-test\tools\action-contract.js` |
| 业务 Action | 页面级操作和项目相关断言 | `D:\Project\agent-auto-test\tools\business-actions.js` |
| 源码智能 | 扫描前端路由、API、Java Controller、SQL、权限 | `D:\Project\agent-auto-test\tools\source-intelligence.js` |
| 持久化知识 | 合并源码证据和浏览器事实 | `D:\Project\agent-auto-test\tools\business-knowledge.js` |
| 证据与运行产物 | 截图、下载文件、Run 报告 | `D:\Project\agent-auto-test\.test-workbench` |

---

## 3. 关键执行链路

### 3.1 需求到用例

入口主要有两类：

- TAPD Story URL
- 本地 Markdown、JSON、YAML 需求或用例源

`D:\Project\agent-auto-test\tools\requirement-analysis.js` 的主要流程是：

1. 通过 TAPD URL 获取 Story。
2. 如果配置了 `CHANGE_ANALYZE_URL`，调用外部分析服务。
3. 否则使用本地启发式分析。
4. 调用系统路由判断目标系统。
5. 生成 draft case。
6. 计算 coverage matrix。
7. 再由 `case-generator.js` 生成普通、原子或知识驱动用例。

需求分析阶段不会直接生成可执行 Playwright 用例，而是保留：

```js
actions: []
metadata.status: 'draft'
```

这可以避免从需求文本中猜测不可靠的 selector、账号和测试数据，是当前设计中比较合理的安全边界。

### 3.2 系统路由

`D:\Project\agent-auto-test\tools\system-routing.js` 使用项目配置中的显式名称、路由和业务特征进行分类，而不是把 Market Admin 和 Dasheng 规则全部写死在路由代码里。

当前分类结果包括：

- `market-admin`
- `dasheng`
- `cross-system`
- `unknown`

当系统归属为 `unknown` 时，会阻止生成可执行 UI 路径，避免在系统未确认时猜测入口或 selector。

### 3.3 覆盖规划

`D:\Project\agent-auto-test\core\coverage-planner.js` 当前定义 8 个通用覆盖维度：

1. navigation：导航与入口
2. structure：页面结构与字段
3. filters：筛选、排序与分页
4. data-consistency：UI/API/数据库一致性
5. export：导出与文件内容
6. mutation：新增、编辑与删除操作
7. permissions：权限与角色
8. negative：空数据、异常与边界

每个维度会根据需求文本证据生成原子测试点。例如：

- 入口定位
- 路由、标题和系统身份
- 系统切换
- 表格列和行渲染
- 单条件、组合条件和重置
- UI/API/DB 一致性
- 导出文件结构和内容
- 权限矩阵
- 空数据和异常提示

当前覆盖规划更接近“测试范围规划器”，而不是完整的语义测试生成器。

### 3.4 TestTask

`D:\Project\agent-auto-test\tools\test-task-state.js` 将以下内容固化为任务定义：

- case source
- case source revision
- 用例选择范围
- actors
- execution policy
- data refs

创建时计算：

```text
definition_revision = sha256(taskDefinition)
```

并且在加载任务时重新校验：

- case source 是否发生变化
- case ID 是否存在
- Action 是否合法
- 所需 capability 是否已授权
- 是否包含 direct database write

这一层承担了“测试任务不可漂移”的职责。

### 3.5 Run、Attempt 和 Checkpoint

`D:\Project\agent-auto-test\tools\run-state.js` 中的 Run 记录包括：

```yaml
run_id
test_task_id
test_task_revision
case_source_revision
run_kind
status
environment_ref
actors
execution_policy
cursor
blockers
results
state_version
```

每个用例执行会产生一个 Attempt：

```yaml
attempt_id
outcome
evidence_mode
checkpoint
actual
evidence
defect_refs
actor_ids
required_capabilities
started_at
completed_at
```

Checkpoint 当前包括：

```text
before_action
action_dispatched
effect_confirmed
```

这说明 Harness 已经在向“可审计、可中断、可恢复的测试执行框架”演进，而不是简单的脚本执行器。

### 3.6 Playwright Runner

`D:\Project\agent-auto-test\tools\playwright-runner.js` 目前同时负责：

- TestTask 和 Run 加载
- 环境和项目目录加载
- Chromium 生命周期
- 多 actor BrowserContext
- Action 分发
- API 请求
- DB 查询
- 网络 Mock
- 下载与 Excel 校验
- 截图
- checkpoint 更新
- Attempt 完成
- Run 完成

当前执行过程大致如下：

```text
executeRun
  └── executeCase
        ├── startAttempt
        ├── launch browser
        ├── create actor contexts
        ├── for each action
        │     ├── before_action
        │     ├── performAction
        │     ├── action_dispatched
        │     ├── screenshot
        │     └── effect_confirmed
        ├── finishAttempt
        └── close contexts/browser
```

---

## 4. 当前架构的优点

### 4.1 领域对象已经比较清晰

当前不是简单的：

```text
case.json → playwright
```

而是：

```text
Case Source → TestTask → Run → Attempt → Evidence
```

这为后续支持回归运行、失败重试、审计、通知、多账号和报告聚合提供了基础。

### 4.2 需求规划与执行已经开始分离

通用覆盖逻辑位于：

```text
D:\Project\agent-auto-test\core\coverage-planner.js
```

项目特定信息则主要位于：

```text
D:\Project\agent-auto-test\projects\market-system\system-catalog.yaml
```

这比将所有业务规则直接写入执行器更容易扩展。

### 4.3 缺少资源时不会猜测为可执行

原子测试点缺少 selector、账号、API 或数据规则时，会被标记为 `blocked`，而不是生成虚假的 executable case。

这对避免“自动化测试假通过”非常重要。

### 4.4 DB 写入采用双重授权

`D:\Project\agent-auto-test\tools\database.js` 将数据库操作分为查询和受控写入：

- `db-query` 只允许 SELECT、SHOW、DESCRIBE、EXPLAIN、WITH 等只读语句
- `db-write` 只允许单条 INSERT、UPDATE、DELETE、REPLACE
- 环境必须设置 `database_mode: read-write`
- TestTask 必须显式授权 `direct-db-write`
- 禁止多语句、DDL、可执行注释和事务控制
- UPDATE/DELETE 默认必须包含 `WHERE`；全表操作需要 Action 显式设置 `allowFullTable: true`
- `read-only` 和 `disabled` 模式继续用于不允许写入的环境
### 4.5 已经有能力模型

当前能力包括：

```text
ui-write
api-write
db-read
direct-db-write
frontend-mock
file-read
permission-check
multi-account
fault-injection
```

这为后续做环境级限制、生产保护和不同类型任务的权限隔离提供了基础。

---

## 5. 主要优化建议

## P0：Run 状态持久化的一致性与并发安全

### 当前问题

`D:\Project\agent-auto-test\tools\run-state.js` 中的 `saveRun()` 基本是：

```text
读取完整 run
修改内存对象
重新写回 run.yaml
```

`D:\Project\agent-auto-test\tools\common.js` 中的 `atomicWrite()` 能避免产生半文件，但不能避免并发写入导致的丢失更新。

例如两个进程同时读取 `state_version = 10`：

```text
进程 A：读取 10 → 修改 → 写入 11
进程 B：读取 10 → 修改 → 写入 11
```

后写入者会覆盖先写入者的修改。

### 可能造成的风险

- Attempt 记录丢失
- checkpoint 回退
- 一个 case 的结果覆盖另一个 case
- Run 状态与实际执行状态不一致
- 中断后无法判断真实动作是否已执行

### 建议

短期改造：

1. 增加 Run 文件锁。
2. 写入前校验期望 `state_version`。
3. 版本冲突时拒绝写入并重新加载。
4. 每次状态更新增加唯一事件 ID。

长期改造：

```text
Run Metadata      → SQLite / PostgreSQL
Attempt Events    → append-only event table
Case Results      → relational table
Evidence Metadata → artifact manifest
Screenshots/File  → filesystem / object storage
```

Run YAML 可以继续保留为导出格式，但不应长期承担并发状态数据库的职责。

---

## P0：执行恢复还没有形成完整闭环

### 当前问题

Run 中已经保存：

```yaml
cursor:
  case_id
  attempt_id
  step_index
  checkpoint
```

中断时也会记录 `reconcile_required`。

但是 `D:\Project\agent-auto-test\tools\playwright-runner.js` 的执行循环仍然从第 0 个 Action 开始：

```js
for (let index = 0; index < actions.length; index += 1) {
  // execute action
}
```

当前没有完整实现：

- 根据 cursor 跳转到中断位置
- 判断上一个 Action 是否已经生效
- 对已执行 Action 做幂等处理
- 恢复浏览器上下文和页面状态
- 对已发出的写操作进行补偿或人工确认
- 真正的 `resume` CLI

### 建议

为每个 Action 增加恢复元数据：

```yaml
- action_id: submit-query
  action: click
  selector: ...
  idempotency: safe
  retry_policy:
    max_attempts: 2
  recovery:
    verify_before_replay:
      action: expect-visible
      selector: ...
```

不同 Action 可以定义不同恢复策略：

| Action 类型 | 建议恢复策略 |
|---|---|
| `goto` | 可重复执行 |
| `fill` | 可重复执行 |
| `click` | 先验证结果，再决定是否重放 |
| `submit` | 默认不可盲目重放 |
| `download` | 重新捕获并比对文件 |
| `api-write` | 必须带 request-id 或幂等键 |
| `db-query` | 可重新执行 |
| `mock-response` | 重新安装 Mock |

---

## P0：增加网络和凭证安全边界

### 当前问题

`goto` 和 `api-request` 可以根据用例直接访问任意 URL。当前 `safeNavigationUrl()` 主要负责脱敏输出，并不限制目标地址。

如果用例来源包含 TAPD、外部分析服务或模型生成内容，可能产生：

- SSRF
- 访问内网敏感服务
- 凭证被带到非预期域名
- 测试数据外泄
- 访问云元数据服务

### 建议

在环境配置中增加网络策略：

```yaml
network_policy:
  allowed_hosts:
    - 192.168.0.215
    - localhost
  allowed_schemes:
    - http
    - https
  allow_cross_origin_api: false
```

并在以下 Action 统一校验：

- `goto`
- `goto-system`
- `api-request`
- `mock-response`

同时建议：

- 凭证只从环境配置注入，不允许写入 case source。
- 记录结果时对 URL query、header、body 中的敏感字段统一脱敏。
- 对截图增加敏感信息检测或可选遮罩。

---

## P1：拆分 Playwright Runner

`D:\Project\agent-auto-test\tools\playwright-runner.js` 当前约 700 行，同时承担配置、状态、浏览器、Action、DB、文件、证据和错误处理，已经接近“大编排模块”。

建议拆分成：

```text
runner/
  run-executor.js
  case-executor.js
  action-dispatcher.js
  action-context.js
  session-manager.js
  checkpoint-manager.js
  artifact-manager.js
  result-classifier.js

actions/
  registry.js
  browser-actions.js
  assertion-actions.js
  api-actions.js
  database-actions.js
  file-actions.js
  mock-actions.js
```

目标执行流程：

```js
const plan = await executionPlanner.createPlan(caseDefinition);
const session = await sessionManager.open(plan.actors);

for (const action of plan.actions) {
  await checkpointManager.before(action);
  const result = await dispatcher.execute(action, context);
  await checkpointManager.after(action, result);
}

await artifactManager.commit();
```

这样 Playwright 只是一个执行后端，不再承载整个 Harness 的领域逻辑。

---

## P1：把业务 Action 从核心层移到项目适配器

虽然文档已经开始做 generic/project split，但：

```text
D:\Project\agent-auto-test\tools\business-actions.js
```

仍然包含明显的 Market/Dasheng 页面绑定，例如：

- `.process-section`
- `.module-title`
- `选剧&素材生产`
- `测剧`
- `追剧`
- `请输入剧ID或名称`
- `请选择投放组`
- `请选择短剧类型`
- Element UI 结构

因此这个文件实际上是：

```text
通用 DOM 操作 + Market 页面语义适配器
```

建议拆成：

```text
core/actions/
  locator.js
  table.js
  download.js
  assertions.js

projects/market-system/
  actions/
    market-locators.js
    process-sections.js
    business-actions.js
```

核心层只保留通用能力：

- role
- label
- placeholder
- css
- generic table
- generic download
- generic assertion

项目层提供：

```js
marketAdapter.resolveSection('process-production');
marketAdapter.resolveField('drama-id');
marketAdapter.resolveExportButton('process-management');
```

---

## P1：建立单一 Action Registry

当前 Action 信息分散在多个位置：

- `action-contract.js`：支持列表、能力和参数校验
- `playwright-runner.js`：实际执行的 `switch`
- `business-actions.js`：业务 Action 列表和执行逻辑

新增 Action 时容易漏改其中一个位置。

建议建立统一注册模型：

```js
registerAction({
  name: 'expect-table-row-count',
  category: 'assertion',
  capabilities: ['ui-read'],
  schema: {...},
  execute: performTableRowCount,
  retry: {...},
  redaction: {...},
});
```

由 Registry 自动提供：

- supported actions
- capability 计算
- 参数校验
- dry-run 描述
- CLI help
- 失败分类
- Action 文档

同时不建议继续允许 Action 通过任意字段自行声明 capability。能力应由 Registry 根据 Action 类型和参数推导。

---

## P1：移除项目路径和业务词的硬编码

当前项目目录和业务词仍然位于代码中：

```text
D:\Project\agent-auto-test\tools\source-intelligence.js
```

其中包含：

- `DEFAULT_PROJECTS`
- `BUSINESS_TERMS`
- `D:/Project/market` 默认源码路径

项目目录中也存在：

```yaml
source_root: D:/Project/market
```

建议改为：

```yaml
source_root_from_env: MARKET_SOURCE_ROOT
```

或者由 CLI 显式传入：

```powershell
npm run sources -- scan --source-root "$env:MARKET_SOURCE_ROOT"
```

对于多项目场景，应避免在缺少配置时隐式回退到 `market-system`，而应该要求明确提供 project config。

---

## P1：Source Intelligence 改成增量索引

`D:\Project\agent-auto-test\tools\source-intelligence.js` 当前每次都会：

1. 递归扫描整个源码目录。
2. 读取所有文本文件。
3. 对每一行执行多组正则匹配。
4. 生成完整 YAML。
5. 每种 evidence 最多保留 400 条。

当前生成的资产规模已经比较大：

- `source-catalog.yaml` 约 2.2 MB
- `business-knowledge.yaml` 约 2.3 MB
- 多个项目合计超过 10,000 个文件
- 多类 evidence 已达到 400 条限制

### 主要问题

1. 每次全量扫描成本较高。
2. 不能精确复用未变化文件的解析结果。
3. 达到 400 条后缺少明确的截断统计。
4. 正则提取对复杂语法的准确性有限。
5. 业务词和项目目录与代码耦合。
6. 缺少统一的资产 ID 和依赖关系图。

### 建议

采用增量索引：

```text
source-index/
  manifest.json
  files/<sha256>.json
  aggregates/routes.json
  aggregates/apis.json
  aggregates/sql.json
```

流程：

```text
文件 hash
  → 未变化则复用旧解析结果
  → 变化文件重新解析
  → 增量更新聚合索引
```

同时输出：

```yaml
counts:
  total_routes: 1820
  persisted_routes: 400
truncated:
  routes: true
  permissions: true
  business_terms: true
```

如果源代码结构相对稳定，可以逐步引入 TypeScript/Vue AST、Java/XML Parser 和 SQL Parser，减少正则误报。

---

## P1：增强 Business Knowledge 的证据血缘

当前知识文件已经维护了 `provenance`，例如 source catalog 和 browser evidence 的 revision。这是正确方向。

当前知识快照生成于 **2026-09-20**，状态检查显示 source catalog 和 browser evidence 当前仍然匹配。

但还可以进一步增强：

1. 为每一条事实增加统一 `evidence_id`。
2. 为每个可执行资产保存完整来源链。
3. 建立 source evidence 和 browser evidence 的冲突模型。
4. 记录 browser evidence 的环境、账号、访问时间。
5. 对局部事实维护 stale 状态，而不是只有整体 current/stale。
6. 只有 `verified + not-expired + has-oracle` 的资产才能进入可执行用例。

建议事实结构：

```yaml
fact_id: fact-route-0001
kind: route
value: "#/newdz/processmanage/bytedance/kanban"
provenance:
  - source_catalog: ...
  - browser_evidence: ...
observed_at: 2026-09-20T...
environment: test-210
actor: primary
confidence: 0.92
status: verified
```

---

## P1：持久化格式需要分层

当前 TestTask、Run、知识和证据主要使用：

```text
YAML / JSON / PNG / 下载文件
```

这适合本地调试、离线审计和人工查看，但不适合：

- 多执行节点
- 并发执行
- Web UI 查询
- 大规模回归
- 运行趋势分析
- 失败聚合
- 执行队列

建议分成：

```text
元数据层：SQLite / PostgreSQL
制品层：文件系统 / S3 / OSS / MinIO
导出层：YAML / JSON / Markdown
```

例如：

```text
Run metadata      → DB
Attempt result    → DB
Screenshot        → object storage
Download          → object storage
Run manifest      → DB + JSON export
```

---

## P1：提高浏览器执行吞吐

当前 `executeCase()` 为每个 Case 启动一个 Chromium，然后创建 actor context，结束后关闭浏览器。

优点是隔离性强，缺点是启动成本高。

建议支持三种模式：

```text
isolated:
  每个 case 独立浏览器

context:
  一个 browser，多 case 独立 context

session:
  多个 case 复用登录上下文
```

同时，当前 `executeRun()` 按 Case 完全串行执行。可以增加：

```yaml
execution_policy:
  browser_scope: context
  max_parallel_cases: 4
```

但并行前需要明确：

- actor 是否冲突
- 测试数据是否共享
- 是否依赖前序 case
- 下载目录是否隔离
- 是否操作相同账号
- 是否需要资源锁

建议在 Case 中增加：

```yaml
execution:
  isolation_key: account-primary
  depends_on: []
  parallelizable: true
  resource_locks:
    - market-admin
```

另外，每个 Action 的 checkpoint 都重新写整个 Run 文件，写放大明显。短期可以对普通 Action 批量写入，对关键 Action 立即落盘；长期建议使用 append-only event log。

---

## P1：Evidence 增加完整性和索引

当前截图和下载文件保存到：

```text
D:\Project\agent-auto-test\.test-workbench\evidence
```

Run 中保存的是相对路径，但还缺少统一的 Artifact Manifest。

建议每个制品记录：

```yaml
artifact_id: artifact-...
run_id: RUN-...
attempt_id: ATTEMPT-...
kind: screenshot | download | trace | video | log
path: ...
sha256: ...
size: ...
created_at: ...
content_type: image/png
redaction_status: applied
```

这样可以支持：

- 证据防篡改校验
- 报告中稳定引用
- 失败重放
- 大文件归档
- 过期清理

---

## 6. 测试体系建议

当前 `npm test` 结果为：

```text
34 tests passed
0 failed
```

现有测试主要覆盖：

- Action contract
- 状态机
- mock page
- source intelligence
- routing
- knowledge planner
- file assertion

建议继续增加以下测试类型。

### 6.1 真浏览器端到端测试

建立一个最小 fixture server，覆盖：

- 登录
- 表格
- 筛选
- 下载
- API error
- permission denied
- network mock

验证完整链路：

```text
TestTask → Run → playwright-runner → evidence → finish
```

### 6.2 中断恢复测试

至少测试：

- 在 `before_action` 中断
- 在 `action_dispatched` 中断
- 在 `effect_confirmed` 中断
- 重复 resume
- Run 文件被并发修改
- 前一个 Action 已生效但状态未落盘

### 6.3 安全测试

建议覆盖：

- `goto` 访问未授权域名
- `api-request` 访问内网敏感地址
- URL query 中的 token 是否脱敏
- 错误信息中是否出现密码
- 下载路径穿越
- Action capability 注入
- SQL 注释绕过
- SQL 多语句
- Mock 规则过宽

### 6.4 Action 契约一致性测试

Action Registry 化后，自动检查每个 Action 都具备：

- schema
- capability
- executor
- dry-run handler
- error category
- redaction policy

---

## 7. 推荐目标架构

```text
src/
  domain/
    case/
    task/
    run/
    attempt/
    capability/
    evidence/

  planning/
    requirement/
    routing/
    coverage/
    case-generation/

  execution/
    runner/
    session/
    checkpoint/
    retry/
    recovery/

  actions/
    registry/
    browser/
    assertion/
    api/
    database/
    mock/
    file/

  adapters/
    project/
      market-system/
    source-intelligence/
    browser-observation/
    tapd/
    feishu/

  persistence/
    run-repository/
    task-repository/
    evidence-repository/
    knowledge-repository/

  config/
    schema/
    loader/
    migrations/
```

核心接口可以类似：

```js
class RunRepository {
  async create(run) {}
  async load(runId) {}
  async compareAndSwap(runId, expectedVersion, patch) {}
  async appendEvent(runId, event) {}
}

class ActionRegistry {
  register(definition) {}
  get(actionName) {}
  validate(action) {}
  capabilities(action) {}
  execute(action, context) {}
}

class ProjectAdapter {
  classifyRequirement(input) {}
  resolveNavigation(target) {}
  resolveLocator(name, context) {}
  resolveOracle(name, context) {}
  getEnvironmentProfile(environmentRef) {}
}
```

---

## 8. 推荐落地顺序

### 第一阶段：正确性和安全

优先完成：

1. Run 文件锁或 SQLite/CAS。
2. 完善 resume/recovery。
3. 统一 Action Registry。
4. 增加 URL/Host allowlist。
5. 限制 capability 只能由 Registry 推导。
6. 为 Evidence 增加 hash 和 manifest。

### 第二阶段：执行器和项目适配层

1. 拆分 `playwright-runner.js`。
2. 将 Market 特定逻辑移入项目适配器。
3. 将 locator、oracle、页面结构配置化。
4. 将 source intelligence 的项目目录和业务词移入项目配置。
5. 去掉默认 `market-system` 的隐式兜底。

### 第三阶段：规模化与性能

1. Browser / Context 复用。
2. Case 并行执行。
3. 增量源码扫描。
4. 大型知识文件索引化。
5. Run、Attempt、Evidence 元数据数据库化。
6. 加入执行队列和 worker。

---

## 9. 最重要的三个改造点

如果当前只能优先做三个改造，建议是：

### 1. Run 状态从全量 YAML 覆盖写升级为事件 + 快照

这是并发、恢复、审计和分布式执行的基础。

### 2. Action 从 `switch` 升级为 Registry

这是解决扩展性、契约重复、能力控制和文档同步问题的关键。

### 3. 业务 Action 从核心 Runner 中隔离出去

目前项目适配逻辑仍然存在于 `business-actions.js` 和源码扫描器中。若不处理，新增第二个项目时核心代码仍会持续被污染。

---

## 10. 总体评价

当前 Harness 已经从“Playwright 脚本集合”进入了“带任务、运行、能力和证据的测试执行框架”阶段。

下一阶段的重点应从：

```text
增加更多业务 Action
```

转向：

```text
强化执行内核、状态一致性、安全边界和项目适配器隔离
```

当前最需要补的不是功能数量，而是：

- 可靠恢复
- 并发一致性
- 可验证证据
- 明确的安全策略
- 稳定的核心/项目边界
