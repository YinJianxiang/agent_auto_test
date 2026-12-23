# 执行框架隔离验收记录 · 2026-12-19

## 口径与结果

Windows 本机，基线为本轮改造前工作区副本（含原有未提交内容），而非 Git HEAD。未执行媒体操作、远程写入或真实投递。结果为单轮实测，不是 SLA 或跨机器预测。旧版副本为本机临时文件；副本不可用时，不带参数可复测同一版本冷启动/即时报告与复用/批次的差异。

```powershell
$before = Join-Path $env:TEMP 'perf-before-3bfcc681-40ea-42f8-ac08-9ccad19e9dc5\tools'
node scripts/benchmark-run-browser.js "$before\playwright-runner.js"
node scripts/benchmark-tool-execution.js --before $before --history 100
node scripts/benchmark-tool-execution.js --before $before --history 0
node scripts/self-test.cjs
node scripts/distribution/build.cjs --check-only
```

| 隔离工作量 | 对照 | 优化 |
|---|---:|---:|
| 13 条回环页面，PASS 数 | 13 | 13 |
| Chromium 启动次数 / 启动累计 ms | 13 / 3510 | 1 / 246 |
| context 数 / 实际导航数 | 13 / 13 | 4 / 4 |
| 页面基准总 ms | 21218 | 9271 |
| 100 条合成历史，22 次本地工具，总 ms | 29305.7 | 7510.0 |
| spawn 至 close 累计 ms | 5385.8 | 6080.6 |
| 工具额外开销 ms（总时间减上项） | 23919.9 | 1429.4 |
| 调用记录读取 / 工具索引写入 | 4906 / 44 | 122 / 1 |
| 需求汇总 / 首页刷新 | 22 / 22 | 1 / 1 |

页面基准只替换旧 runner，其他依赖一致，10 条允许同页面断言，3 条独立。浏览器启动减少 92.3%，总耗时下降 56.3%。工具对照替换旧工具及输出链路；框架额外开销下降 94.0%，不是子进程加速。无历史另测 6320.0→1801.7 ms（71.5%），调优中曾测得 64.7%，不能保证所有环境达到 70%。上述计时取修复投递幂等前的隔离对比；后续按 Run 摘要冻结报告统计，完整自测 555/555 通过，发布清单自检 301 文件通过。

历史审计中 22 次外层区间合计 117.946 s，首事件前 6.843 s、事件间 19.842 s、末事件后 91.261 s。旧实现的重复扫描和重建在隔离对比中可重现，不能据此精确归因全部尾段。11 组两轮查验共 68.230 s，原固定预算 66 s，不能据此取消完整性复核。两路页面证据时间有重叠，13 条 attempt 在末尾批量登记，不能用这些登记耗时代表用例实际运行。未重跑真实 13 条同类业务，3–5 分钟目标尚未验证。

## 相对工作区快照的修改文件清单

```text
tools/agent-workflow.js
tools/business-actions.js
tools/case-batch.js
tools/case-source.js
tools/code-assistance.js
tools/common.js
tools/context-preflight.js
tools/data-cli.js
tools/data-fixtures.js
tools/execution-performance.js
tools/knowledge/context.js
tools/output-report.js
tools/output-store.js
tools/playwright-cli.js
tools/playwright-runner.js
tools/requirement-contract.js
tools/reusable-flow.js
tools/run-browser.js
tools/run-report.js
tools/run-state.js
tools/test-task-state.js
tools/tool-execution-cli.js
tools/tool-execution.js
tools/ui-wait.js
test/execution-performance.test.js
test/review-reuse.test.js
test/run-browser.test.js
test/tool-execution-batch.test.js
test/ui-wait.test.js
scripts/benchmark-run-browser.js
scripts/benchmark-tool-execution.js
scripts/distribution/build.cjs
skills/agent-workflow/SKILL.md
skills/test-execution-preflight/SKILL.md
docs/runtime/execution-performance.md
docs/runtime/review-reuse.md
docs/runtime/tool-execution.md
docs/runtime/execution-benchmark.md
```
