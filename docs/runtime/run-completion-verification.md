# Run 完成判定验收（OPT-014）

2026-09-30：框架完成判定已修复并验收；全套66/66测试通过，包含真实Chromium子集执行。无需用户重复验收。以下步骤供后续复现，不代表业务规则或真实环境造数已验收。

## 快速复核

在项目根目录运行：

```powershell
node --test test/run-completion.test.js
```

预期 6 项测试全部通过。最后一项会启动无头 Chromium，实际执行本地页面的两条用例，不访问业务环境、不造业务数据。

验证范围：空 Run、部分执行、全部通过、失败、缺数据、阻塞、跳过、执行错误、未结束的重试、清理未完成/失败，以及未核对的副作用。

## 用真实任务复核

使用一个至少有两条可执行用例的任务，创建新的 Run；不要使用之前已经 completed 的 Run。将下面占位路径与 ID 替换为自己的值。

```powershell
npm run runs -- create --task <task.yaml>
npm run execute -- --run <返回的run.yaml> --case-id <第一条用例ID>
```

第一条通过后，执行输出与 run.yaml 中应看到：

- `status: running`。
- `summary.counts.PASS: 1`，其余用例计入 `NOT_RUN`。
- `summary.all_finished: false`、`summary.outcome: INCOMPLETE`。
- `summary.case_outcomes` 列出每条计划用例的状态。

此时手动要求完成必须拒绝：

```powershell
npm run runs -- complete --run <run.yaml>
```

预期报 `RUN_CASES_INCOMPLETE`，不得变为 completed。随后逐条执行剩余用例，全部产生最终结果才允许 completed。

## 状态含义

`status: completed` 只代表计划用例均已结束，不能据此判断测试通过。是否通过请看 `summary.outcome`：

| 汇总结果 | 含义 |
|---|---|
| PASS | 所有计划用例最后一次尝试均通过，且无需清理或已清理 |
| FAIL | 至少一条用例失败 |
| BLOCKED | 存在 NO_DATA 或 BLOCKED |
| SKIPPED | 全部结束，但存在跳过，不能称为全通过 |
| ERROR | 存在执行错误或造数生命周期错误 |
| INCOMPLETE | 存在未执行/执行中用例，或清理尚未完成 |

多种情况并存时，汇总优先级为 ERROR、FAIL、BLOCKED，再判定是否完整；始终同时检查 `all_finished` 和分类计数。进行中的尝试不把其初始 NO_DATA 当作最终缺数据结果。重试以最后一次尝试汇总，历史尝试保留；未结束的历史尝试仍阻止完成。

清理异常会保留 Run error；不提供绕过清理直接完成的入口。执行器通知摘要使用实际 status/outcome，不再固定写“已完成”。

本次不改变 CLI 的业务失败退出码策略（OPT-027）、并发锁与中断恢复（OPT-013/015），也不自动修正历史 completed Run。选例中的 excluded/retired/phase_deferred 没有执行结果时仍显示 NOT_RUN；如需调整本轮范围，应修改任务选例并新建 Run，不能用缩小执行子集来宣告全任务完成。
