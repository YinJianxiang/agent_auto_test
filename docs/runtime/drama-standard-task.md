# 过程管理标准任务自动造数

2026-09-30，TAPD 1166882899001024836 的“剧 ID 精准筛选三表联动”已接入标准 TestTask → Run → Playwright 入口。

## 使用

在项目根目录执行 `npm run test:drama`。命令按当天日期生成冻结用例和任务，新建Run，再调用正常的执行CLI。标准执行器负责造数、执行、清理，未调用旧验证子脚本。

只生成任务、不写库：`node scripts/create-drama-fixture-task.js`。随后使用输出的 `npm run execute -- --run ...` 执行，或追加 `--dry-run` 检查。输出包含任务、Run、截图及清理清单路径。

## 配置和边界

业务配方在 `scripts/create-drama-fixture-task.js`。两个已验证的剧ID各生成一行选剧、一行人员明细，共4行；用唯一投放组UUID隔离。三表筛选前各含两个剧，筛选后各1行且仅目标剧。预期行数来自配方，不从当前查询结果推算。清理由通用 `tools/data-fixtures.js` 执行。

环境文件 `environments/drama-fixture-test.json` 固定允许 `192.168.1.42:3306/market`，凭据从现有环境变量读取。若当天有其他报表数据，准备检查失败并清理本次数据，不删除其他记录，也不在不可控背景数据下判断2行预期。

业务动作现在可解析 `${RESULT:fixtures...}`；日期选择新增calendar模式，通过点击日期选择控件填写，不移除readonly属性。

仅覆盖这个已配置场景，不代表其他用例自动获得造数配方。不验证投放组名称、ROI口径或生产素材ETL。日期必须位于当前日历显示月份，长期复跑应重新生成当天任务。

## 真实验证

| 场景 | Run | 结果 |
|---|---|---|
| 正常流程 | RUN-20260930091625-4d63c3 | completed / PASS；三表2→1行；清理完成 |
| 故意追加错误断言 | RUN-20260930091727-d8f5e1 | completed / FAIL；清理完成；退出码1 |

Run文件位于 `.test-workbench/runs/<Run ID>/run.yaml`，同目录记录fixture manifest。独立数据库查询确认两次运行的隔离数据残留均为0。全套测试69/69通过。

负向复现：`npm run test:drama -- --negative-control`，预期FAIL及退出码1。它用于验证失败报告和清理，不代表业务缺陷。执行CLI对FAIL/ERROR/BLOCKED返回非零退出码；completed仅表示执行结束。

真实环境强杀后的恢复演练仍待完成，OPT-035保持部分完成。
