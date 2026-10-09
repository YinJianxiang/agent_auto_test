# 中断后的造数清理与Run恢复

2026-10-09：完成单机、造数已提交后子进程强杀的真实MySQL演练。

## 使用入口

```powershell
npm run fixtures -- recover-run <run.yaml> <environment.json>
```

命令读取Run对应的冻结任务与run目录内全部fixture manifest，校验任务版本、Run归属、数据配方、目标数据库和表映射，再按各自UUID清理。环境仍必须为已授权的测试目标；凭据沿用.env，不能把生产库当测试环境恢复。

恢复不会自动重跑用例。清理成功后，Run为interrupted，未结束的attempt为ERROR，data_fixtures为cleaned，cursor.reconcile_required=true。保留已完成attempt结果和原有checkpoint，不把清理成功当作测试通过。需先核对业务副作用，再决定新建Run；未核对时标准入口拒绝直接续跑。

拒绝清理仍存活进程持有的数据；拒绝清单属于其他Run、任务定义变化、数据库目标不匹配。恢复失败保留cleanup-failed及Run error，可重试；重复成功恢复不会重复插入数据。

旧的 `cleanup <task> <environment> <manifest>` 仍保留为单清单工具，它不更新Run，标准任务优先用recover-run。没有manifest时拒绝猜测数据归属，不执行广泛删除。

## 真实验收

脚本：`node scripts/verify-fixture-crash.js`。它创建受控子进程，使用共享造数模块及Run/Attempt状态；本次不启动业务浏览器，也未调用业务写接口。

1. 父流程创建4行独立对照数据。
2. 子流程提交4行测试数据并开始attempt；进程存活时恢复被拒绝。
3. 父流程仅对自己启动的子进程执行强制结束，确认提交的4行仍存在。
4. 残留锁阻止直接再次造数。
5. recover-run清理子流程4行，独立对照组仍为4行。
6. 重复恢复成功；Run保持中断错误，直接start-attempt被拒绝。
7. 父流程最后清理对照组；独立查询确认两组总残留0。CLI recover-run也实际验证。

报告：`.test-workbench/reports/fixture-crash/1791517408279/report.json`。
Run：`.test-workbench/runs/RUN-20261009034328-d9d66e/run.yaml`。
本地76/76测试通过，覆盖恢复失败后重试、外来Run清单、存活进程保护、Run状态与幂等恢复。

## 剩余范围

这不是后台自动监控或无人工核对的断点续跑。未完成跨机器/PID复用识别、多个恢复进程争抢陈旧锁、恢复自身被强杀、数据库提交瞬间断电以及业务UI/API副作用后的恢复演练。Windows状态文件偶发EPERM也尚未在本项修复。OPT-015和OPT-035保留部分完成，单机已提交造数的恢复与Run同步单独记录为OPT-038完成。
