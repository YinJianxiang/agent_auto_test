# 独立指标预期验证（OPT-020）

最新：用户口径已确认；R3 ROI真实校验PASS；针尖使用率探测期望30%、实际60%，保留FAIL并标明分子字段映射假设。两次清理残留0，72/72框架测试通过。详见[drama-confirmed-rule-results.md](drama-confirmed-rule-results.md)。历史“待确认”以最新记录为准。

2026-10-09补充：已核对当前查询源码、上游候选仓库及测试库字段注释，剩余口径仍缺关键证据，具体确认问题见[drama-metric-confirmations.md](drama-metric-confirmations.md)。未将代码现状视为正确业务标准。

2026-09-30：完成本需求的一组汇总指标验收，完整OPT-020保持部分完成。

## 依据

TAPD 1166882899001024836；原文缓存 `.test-workbench/requirements/dingtalk-ydxXB52LJqe3rLMRHZapBKo7JqjMp697.md`。58/64行定义IAA/IAP总消耗，67行明确IAP ROI=收入之和/消耗之和，83/85行定义R3项目数和抖音号数求和。任务保存原文SHA256。

使用requirement-document技能调用Harness重新获取时，单文档状态FAILED（连接被拒绝），顶层READY_FOR_CODEX不能视为成功。因此采用已有完整正文缓存，不声称核实最新版本。请求结果保存在 `.test-workbench/requirements/metrics-source.json`。

验证从受控报表行开始，覆盖查询汇总及页面展示，不证明广告分类、素材命名、业务线归属或素材去重的上游ETL正确。人员明细是聚合输入，不等于验证真实业务线映射。

## 独立预期和实测

两个剧各生成1条汇总行与2条人员明细，共6行，以UUID投放组隔离；筛选目标剧后核对：

| 指标 | 配方输入 | 独立预期 | 页面实际 |
|---|---|---|---|
| 选剧针尖/大盘素材量 | 汇总行10/20 | 10/20（透传检查） | 10/20 |
| IAA基建量 | 2、5 | 7 | 7 |
| IAA消耗 | 80、320 | 400 | 400.00 |
| IAP基建量 | 3、6 | 9 | 9 |
| IAP消耗 | 100、300 | 400 | 400.00 |
| IAP ROI | 收入10、90；消耗100、300 | 100/400=0.25 | 0.25 |
| R3基建量 | 4、7 | 11 | 11 |
| R3抖音号数 | 2、5 | 7 | 7 |

预期常量在 `projects/market-system/drama-metric-baseline.js`，不从接口或SQL聚合结果生成。通用expect-table-records记录expected/actual逐字段证据。

- Run `RUN-20260930092751-cdd41d`：PASS，全部字段匹配并清理完成。
- Run `RUN-20260930092845-e27914`：故意将ROI预期改为不加权平均值0.20，准确FAIL：`IAP-cbo ROI: "0.25" != 0.2`，退出码1，清理完成。这是反例验收，不是业务缺陷。
- 本地覆盖漏加、重复加总、错误ROI、空白、错误格式、空结果、重复行反例。全套70/70通过。
- 初次Run `RUN-20260930092729-83005f` 遇到Windows状态文件rename EPERM，记录ERROR且清理完成，未判PASS。此偶发状态写入问题本项未修复。
- 独立查库确认三次运行隔离数据合计残留0行。

运行：`npm run test:drama:metrics`。负向：`npm run test:drama:metrics -- --metric-negative-control`（应FAIL）。原 `npm run test:drama` 仍仅验证筛选。

## 待确认和未覆盖

- IAA ROI原文未明确收入字段/归因口径，暂不加入正式预期。
- R3要求24h ROI，未确认r3_total_income与24h收入映射。
- 素材使用率要求被使用素材去重数/总量；现有Mapper使用AVG(user_create_needle_material_count)/MAX(needle_material_count)，字段和去重依据不足，记录为待核实差异。
- 零消耗、空值、舍入规则、多日期边界尚未完整验收。
- 仅当前渲染记录和人工隔离组，不验证组名字典或上游ETL。
