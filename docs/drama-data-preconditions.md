# 剧ID筛选：数据来源和无数据处理

更新：2026-09-28。

## 最新进展：标准任务入口已接入

2026-09-30：已完成标准TestTask/Run接入，不再仅依赖独立验收脚本。运行 `npm run test:drama` 自动创建当天任务并走正常执行CLI；正常PASS与故意断言FAIL均实际执行且清理完成，两次数据库残留0。全套69/69通过。详见[runtime/drama-standard-task.md](runtime/drama-standard-task.md)。下文各阶段记录保留为历史证据；强杀恢复仍待演练。

## 2026-09-30 最新：通用造数模块真实环境验收通过

此前“测试MySQL写入是否可见”已通过实测解决：当前 `.env` 的目标与另一份明确标记 `AD_CONTROL_DB_ENV=test` 的配置一致，为 `192.168.1.42:3306/market`，表为 InnoDB。写入后真实三个接口和页面均可见，清理后三个接口归零。源码的数据源枚举名仍含 ADB，但不能据此认定该测试部署的物理存储或生产ETL链路。

新增 `scripts/verify-drama-fixtures.js`，仅配置该需求的数据并编排验证；插入、事务、回读、唯一lease、finally清理和恢复清单全部复用 `tools/data-fixtures.js`，没有另外编写业务专用INSERT/DELETE。

本次在当天原本无报表数据的前提下，引用两个已存在的剧 ID（41000000561、41000003336），各生成一行 `user_name=-1` 和一行人员明细，共4行。使用 `deploy_group` 存储本次UUID隔离标记，不新增投放组字典。因此验收范围是剧ID筛选，**不验证真实投放组显示、指标口径或上游素材ETL**。

| 验证 | 结果与证据 |
|---|---|
| 正常造数→可见→筛选→清理→业务读取归零 | PASS；三表筛选前各2行，筛选后各1行且ID匹配；本次残留0；`.test-workbench/reports/drama-fixtures/2026-09-30T08-58-07-178Z/report.json` |
| 页面验证后故意抛出执行异常 | 验收PASS（异常本身未吞掉）；finally清理后残留0，三个接口归零；`.test-workbench/reports/drama-fixtures/2026-09-30T08-57-36-762Z/report.json` |
| 框架回归 | npm test，66/66通过 |

命令：`node scripts/verify-drama-fixtures.js`；异常清理验收：`node scripts/verify-drama-fixtures.js --fail-after-ui`。当天已有数据时脚本拒绝运行，避免用不可控的现存记录充当预期。每次生成不含密码的task/environment配置与持久化fixture manifest，可供通用fixture-cli恢复使用；运行时仍须加载DB环境变量。

子脚本的`origin=existing / writer=not-verified`表示它自身只读、未注册writer；造数发生在外层共享生命周期，来源及清理以外层drama-fixtures报告为准。

剩余：将该需求的数据声明和浏览器断言纳入标准冻结TestTask/Run入口；目前为复用通用生命周期的场景验收脚本。真实环境强杀后的恢复演练、准备/清理失败注入尚未做；OPT-012/035保持部分完成，不宣称所有需求已自动解决缺数据。

## 2026-09-30 配置恢复后复测

用户确认配置完成后重试，目标页面恢复，之前的页面入口阻塞已解除。

- 正向验证 PASS：自动回查发现 9 月 30 日至 21 日均为空，9 月 20 日三接口各有 4 行，选取共同剧 ID `41000000561`。页面筛选前三表各 4 行，目标剧分别占 1/2/2 行；筛选后三表分别 1/2/2 行，ID 全部匹配，非空且目标行数保持。
- 正向报告：`.test-workbench/reports/drama-id-filter/2026-09-30T08-46-07-562Z/report.json`，同目录 `filtered.png`。
- 限定仅查当天：三接口均为 0 行，结果为 `BLOCKED / NO_POSITIVE_TEST_DATA / NO_VERIFIED_WRITER`，没有执行正向断言或误报 PASS。报告：`.test-workbench/reports/drama-id-filter/2026-09-30T08-46-38-349Z/report.json`。
- 此次使用已有数据，没有执行造数或清理。通过范围仅为当前渲染记录的剧 ID、非空及行数保持，不涵盖指标口径、独立数据库预期或全量数据正确性。自动造数验收 OPT-012/035 仍未完成。

## 2026-09-30 实际复验：阻塞，未进入业务断言

用户确认继续使用 TAPD 1166882899001024836 的剧 ID 精准筛选三表联动作为验收场景。

- 使用现有配置登录测试环境成功，打开 `http://192.168.0.215/newdz/home` 后尝试进入既有过程管理路由。
- 多次执行未出现目标三表；截图实际为“外采素材下载”。调整为等待已登录应用导航出现后再切换路由，复测仍未保留目标 hash。尚不能区分部署版本、路由或账号权限原因，不能认定业务功能失败。
- 最新结果 `BLOCKED / wait-report-sections`，证据 `.test-workbench/reports/drama-id-filter/2026-09-30T08-40-46-851Z/report.json` 与同目录 `blocked.png`。
- 未执行正向筛选断言、数据发现或数据库写入，不能沿用 9 月 28 日 PASS 作为本次结果。
- 重新检索 market 目录 Java/XML/SQL/Python/Shell 中的表名，只找到查询与模型（含源码快照）；现有造数知识文档也未确认上游写入任务。文档中的 MySQL 示例 SQL 不证明 ADB 可见性，未执行。

下一步需确认当前部署此需求的测试入口及账号可见权限；页面恢复后继续验证三表筛选。自动造数仍需可验证的测试 ADB 写入/同步入口和隔离清理方案，OPT-012/035不标完成。

## 已确认的数据读取链路

在当前工作区业务源码中核对：

- `D:/Project/market/market-admin/market-admin/src/main/java/com/dz/market/admin/needleReport/controller/NeedleReportController.java`：`/needleReport/5101`选剧、`5102`测剧、`5103`追剧，POST为只读查询。
- 同模块 `service/impl/NeedleReportServiceImpl.java`：三个主查询使用 `DATA_SOURCE_MARKET_DATA_ADB_READ`；随后补齐剧名、投放组字典、热榜等信息。
- 同模块 `mapper/xml/NeedleReportMapper.xml`：源表为 `ad_book_needle_report`；选剧要求`user_name='-1'`；测剧要求其他人员记录，并通过子查询限定有效选剧bookId；按日期、组、剧聚合。追剧同样有选剧范围约束。

这说明“表里有行”不等于“三个接口都有有效数据”。原 `scripts/ad-book-needle-report.js` 只插带测试前缀的用户名，不能单独建立选剧汇总记录，且不能证明其MySQL连接写入会同步到实际ADB读取端。因此没有复用旧seed/cleanup作为自动造数流程。

在所检查的market-admin/api/job/opt源码Java、XML、SQL中，找到了该表模型和查询，尚未确认生产该表的ETL/任务及同步时序。读取链路已追到表，**上游生产链路仍不完整**。源码证据也不等于线上部署版本一致性证明。

## 已落地行为

`tools/data-preconditions.js`提供日期候选、三表共同样本选择和数据生命周期。`scripts/verify-drama-id-filter.js`已接入：

1. 登录后捕获当前页面实际发出的三个查询请求，不猜API地址。
2. 默认按上海日期从当天向前最多14天逐日只读查询；可用`FILTER_LOOKBACK_DAYS`设置1–31天。显式指定起止日期时只查指定范围，不偷偷改日期。
3. 只有三表存在共同非空bookId才判数据就绪。接口失败、登录失效、结构异常与“成功但空数据”分开处理。
4. 用选中的日期和ID驱动真实页面，并再次核对样本可见，防止API查到但页面未生效。
5. 找不到正向数据且没有经过验证的写入适配器时输出`BLOCKED / NO_POSITIVE_TEST_DATA / NO_VERIFIED_WRITER`，附缺数据处理计划，不执行正向断言，不输出PASS。
6. 每次运行单独保存报告、数据事件和截图，避免不同日期的执行结果互相覆盖。

当前页面日历只支持已经显示的月份。接口发现的数据日期超出当前日历面板时明确阻塞，跨月日历导航仍需完善。窗口之外可能仍有数据，窗口内无样本不等于整个环境无数据。

## 数据准备/清理协议：实现了生命周期，尚未启用真实写入

可选writer必须提供`prepare({lease,ranges})`和幂等`cleanup({lease})`，并通过`verified`标记；调用方策略必须明确`environment=test`和`allowWrite=true`。这些只是框架协议，不代替真正的数据库环境校验。

写入前先持久化lease意图；准备后重新调用业务查询确认可见；执行回调完成或抛错后均清理。准备中途失败也调用cleanup；清理失败单独报错并留下lease。`record`在当前脚本写入JSONL，生产接入writer时必须持续保留日志。

该协议已通过测试替身验证，不代表实际ADB造数及回收成功。真实writer必须自行实现限定测试环境、精确归属键、冲突保护、幂等清理和清理结果复核。进程被强杀后的自动恢复尚未实现，lease日志用于识别残留。

本场景未注册writer，没有执行数据库写操作。下一步必须确认报表上游写入/同步机制、测试ADB可写入口和隔离键，才能实现并验证真实自动准备。OPT-012不标记完成。

## 验证证据

- `npm test`：51/51通过，覆盖自动日期选择、跨月日期生成、三表非空条件、接口错误不当空数据、写入策略、准备后可见性、执行/准备失败清理以及清理失败报告。
- 默认14天发现：2026-09-28至21均为空，自动找到2026-09-20的共同样本`41000000561`；页面筛选结果1/2/2行，PASS。报告：`.test-workbench/reports/drama-id-filter/2026-09-28T02-24-09-655Z/report.json`。
- 限定1天发现：2026-09-28三表均为空，在数据前置阶段BLOCKED，未执行正向筛选。报告：`.test-workbench/reports/drama-id-filter/2026-09-28T02-24-28-664Z/report.json`。

运行：

```powershell
node scripts/verify-drama-id-filter.js
# 可选：只检查今天，验证无数据分支
$env:FILTER_LOOKBACK_DAYS='1'
node scripts/verify-drama-id-filter.js
Remove-Item Env:FILTER_LOOKBACK_DAYS
```
