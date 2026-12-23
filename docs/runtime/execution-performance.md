# 批量执行与性能分析

## 使用入口

新工作流按原 `agent next → preflight → execute` 阶段推进；已有需求使用已登记版本和新的回归 Run，按[已审阅版本复用](review-reuse.md)核对失效项。无需业务模块自行建浏览器或重复生成报告。不要并行启动多个 CLI 写同一个 Run。执行工具和诊断不授予业务权限。

- 一次 `executeRun` 共用一个惰性无头 Chromium；预检和正式执行、分开的 CLI 进程、不同 Run 不共享活浏览器。登录预检按 actor 获取内存快照；未配置登录的匿名身份不借用其他 actor。正常用例从独立 context 开始，结束关闭所有页签、路由和监听器。断连仅下一次获取浏览器时重启，不重试已发出的请求。会话失效先核对现场，不自动重放写入。
- 仅串行、同身份、同一静态 HTTP(S) 页面、只读且可以共用页面快照时，同时设置 `metadata.reuse_readonly_page: true` 和首步 `goto.reuse_if_current: true`，后续仅可 `expect-text/visible/url/value`。健康检查失败、页面异常、上条失败或遇到非复用用例就关闭。需要验证刷新、初态、切换身份、异步更新或加载事件时不要设置；默认重新进入并核实路由和页面上下文。
- 造数及清理走 `withTaskFixtures` 或审计过的 `tools/data/session.js`，页面操作和规则配置用项目 flow 库的 `metadata.flow_ref: {id, params}`。按 system 匹配已通过的 live 流程，冻结参数化操作，独立绑定本次预期和断言。`created_resource` 仍要登记和清理。业务触发使用已审阅动作或[独立工具批次](tool-execution.md)，不自动执行历史工具参数。Run 内调用 `executeTool` 默认随批次汇总；外部脚本用 `withToolBatch`，跨进程用 `--defer-reports` 和 `flush`。单次仍即时生成。
- 查询优先声明 `response_path_suffix`，点击前注册响应等待，再验证状态和最终目标对象。需要任务终态用 `wait-for-state` 声明 `selector/success/pending/failure/timeout/interval_ms`，未知状态不能算成功。通用 `tools/ui-wait.js` 的 `waitForCondition(read,{timeout,stable})` 仅轮询无副作用的读取。遮罩消失不代表后台任务完成；需要二次核对或完整观察窗口时保留该校验。显式等待、重击间隔、模拟延迟和磁盘锁的短暂重试不强行消除。

## 依赖与并发

在用例设计及绑定时将下例中的 `execution` 放入该条用例的 `metadata`，受用例文件版本约束。更改后走正常重审、绑定和预检，不改历史 Run。`depends_on` 只引用同一批实际选择的用例 ID。

```json
{"execution":{"mode":"read","resources":["account:sample-a"],"depends_on":["PREP-A"]}}
```

```json
{"execution":{"mode":"write","isolated":true,"resources":["tenant:sample-b","rule:sample-b"]}}
```

默认串行。只有明确独立的 `read` 和 `isolated:true` 且有资源键的 `write` 才能并发；只读还要通过动作与能力检查。键使用统一、非敏感标识，列出所有有竞争的资源，不能仅使用不同用例号声明隔离。共享账号状态或资源未知就保持串行。任务共享 fixture 或 data_refs 一律串行。默认上限 2，底层 `npm run execute -- --run <run.yaml> --dry-run --concurrency 1` 可查看串行 `batch_plan`，正式入口也支持 1–8。不得绕开工作流的执行门禁。

缺依赖或循环在写入前拒绝；前置非 PASS 则后继记为 BLOCKED。每波已启动任务全部返回后才清理或启动下一波。检查点写入同步串行；`active_cursors` 记录多个进行中的尝试，兼容 `cursor` 优先展示未确认提交。出现中断先核对所有未完成尝试及回执，按[现场恢复](fixture-crash-recovery.md)处理。`npm run runs -- report --run <run.yaml>` 只重建报告，不作为业务恢复命令。

## 性能记录

通过返回的 Run 路径定位同目录 `performance.jsonl`。单调时钟记录阶段、用例 ID、可选步骤序号、毫秒数和调用是否正常返回；不保存参数和正文，正常返回不代表业务成功。`case.total` 含尝试登记、步骤、截图和用例资源释放；共享登录、fixture 和批次收尾不均摊。`run.execution` 不含投递。界面动作可标 `performance_stage: business.trigger` 或 `result.wait`；未标注的点击不猜测业务含义。流程外已授权的适配器可用 `withPerformance(runDir, caseId, fn)` 与 `measure(stage, fn, step)` 接入同一采集器。

Run HTML 和 Markdown 均展示阶段累计、最长、逐例耗时和最慢十步。阶段嵌套或并行，不可直接求和。相同 Run 内容摘要首次渲染时固定 `performance-summary.json`，避免再次投递因计时漂移而改变附件摘要。快照之后的 HTML 生成、索引及重导出见原始日志，调用 `require('./tools/execution-performance').analysis(runDir)` 查看最新聚合。旧记录不补造耗时。

## 源码仓库的本地验证

```powershell
npm test
node scripts/benchmark-run-browser.js
node scripts/benchmark-tool-execution.js --history 100
```

浏览器对照默认使用同版每例冷启动，也可追加旧版 `playwright-runner.js` 路径；工具默认同版单次对批量，可加 `--before <旧版tools目录>`。仅传可信源文件。浏览器使用本机回环 13 条（10 条可共用快照、3 条独立），工具执行 22 次本地子进程，额外开销取总墙钟减去串行 spawn 至 close。两组工作量不同，不能相加推断真实业务时长。
