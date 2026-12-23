# 知识路由离线对照

评测问题是：设计阶段给定同一条需求描述，能否找到指定原文、是否选错模块、送入上下文的文本有多大。**不衡量答案正确性、实际模型账单或业务验收通过率。**

## 复现

在项目根目录、同一份工作树执行（PowerShell）：

```powershell
$r = node scripts/knowledge-benchmark.cjs | ConvertFrom-Json
if ($LASTEXITCODE) { throw 'benchmark failed' }
$r.totals | ConvertTo-Json
$r.rows | Select-Object id, exact, ok, skills, hits, items, warnings, gaps
$r.rows | Where-Object { !$_.ok } | ConvertTo-Json -Depth 6
```

仅运行旧索引对照用 `node scripts/knowledge-benchmark.cjs --baseline-only`。脚本输出 JSON，不自动修改标签、发布经验或调用业务系统；命中不足仍保留完整报告，退出码只表示脚本是否正常执行。全量模式逐问调用同步 `context({root,query,stage:'design'})`，使用项目正常本地索引与缓存。保留每问版本、候选文档路径、计数，不输出候选正文或本地任务路径。复测时固定工作树、已发布经验、历史材料及有效期条件；不同机器、不同版本的统计可能变化。

## 样本及判定

[脚本](../scripts/knowledge-benchmark.cjs)将下列原文改写成 11 个短问题，标签独立指定，不从新索引反推。不是逐字用户日志；同一文档跨问题重复计分。

| 标识 | 预期模块（技能名另加 `-testing`） | 原文与判定依据 |
|---|---|---|
| tt | control | [头条当日预估 ROI 刷新](business-knowledge/control/bytedance/client-pre-roi-refresh.md)的适用范围 |
| ks | control | [快手管控](business-knowledge/control/kuaishou/README.md)的阈值纠正 |
| batch | batch-creation | [智擎素材圈选](business-knowledge/batch-creation/std-auto-material-selection.md)与分配，属源码观察 |
| r3 | batch-creation | [R3 素材起量](business-knowledge/batch-creation/r3-material-boost.md)，看板只是入口 |
| dashboard | dashboard | [小时关键行为率](business-knowledge/dashboards/client-key-behavior-metrics.md)的分子纠正 |
| top | dashboard | [消耗 TOP10](business-knowledge/dashboards/bytedance/top-drama.md)与透视表的适用边界 |
| material | material | [外采素材审核](business-knowledge/other/material-review.md)，按剧导出和去审核上下文 |
| ai | ai | [问数业务线与版本矩阵](business-knowledge/ai/ask-number.md) |
| asset | asset | [客户端 APP 资产导入](test-data/assets/client-app-import.md)的模板要求，非已执行业务结论 |
| cross | control + dashboard | 同时要求 ks、dashboard 两篇 |
| none | 无 | 人工负例：冷链温度计校准，不应返回模块或条目 |

- `exactSkills / queries`：返回的技能名称集合与标签完全一致的比例，多选、漏选都错；`hits / targets`：指定原文路径在返回文档中出现的比例，跨模块两篇分别计。`passed / queries` 同时要求技能集合正确、原文全部出现，负例另要求条目为空。`items` 为返回条目数，`candidates` 为可展开文档路径去重数。附加参考可能合理，不把未标注的候选一律判作错误。未评估排序、结论采纳、冲突和过期规则。
- 旧[设计技能](../skills/test-case-design/SKILL.md)与[生成复核](generation-review.md)要求按业务索引阅读，旧工作流由 Agent 人工审阅，不存在可直接拿来打分的旧模块分类器。`directLinks / targets` 只量[一级索引](business-knowledge/README.md)是否直接链接目标，**不能当作旧人工正确率，不能与新命中率相减宣称准确性提升**。沿主题索引继续查，全部目标均可到达。

## 加载量如何比较

`files` 是每问去重后计入模型上下文的完整 Markdown 篇次，不是磁盘读取次数。`chars` 按 Unicode 码点计，文件换行统一 LF；`estimatedTokens` 每问按非 ASCII 字符数 + ASCII 字符数 / 4 向上取整后相加。仅为一致的混合文本粗估，不含公共系统提示、问题、工具外壳、分词差异和缓存折扣。

| 字段 | 计入文本 |
|---|---|
| oldNavigation | 一级索引及沿真实链接到目标前所需主题索引。假设人工一次选对，直链优先、跨模块去重，负例只读一级；不假设过去要读全库。 |
| newResponse | 新接口完整紧凑 JSON，包含摘要、理由、版本、警告、缺口等；未展开任何文档。 |
| newNavigation | 新响应加命中技能正文，与 oldNavigation 对比。 |
| oldReviewed / newReviewed | 各自导航加同一组指定原文，衡量等量审阅；若漏检也计入人工补读，不计定位漏项的额外成本。 |
| newAll | 新导航加全部可展开候选文档（业务知识、配方、模板、运行文档与技能）；历史记录、工具等非文档只计响应。显示无区别展开的代价，不作为推荐操作。 |

样本小、领域词明确、来自同一知识库，非盲测；一次命中不意味着技能正文已理解或原文已审阅。对照是相同工作树上两种阅读策略的预算，不是对过去某次会话的还原。若新路径变长，应如实报告，区分摘要返回、技能加载和逐篇审阅，不能拿摘要与旧全文对比得出节省比例。

使用 `node scripts/knowledge-benchmark.cjs --update-report` 重新测量并仅更新下方标记内的统计。索引、技能或原文变更后，应使用同一次完整运行中的两组数重新对照。

<!-- benchmark:start -->
## 2026-12-18 本机离线实测

一级索引直接链接 2/11，沿索引可达 11/11。新路由技能集合完全一致 11/11，目标原文命中 11/11，综合通过 11/11。返回 59 条，含本机历史摘要 7 条、可展开文档 48 篇次。

| 11 问累计 | 完整文档篇次 | 字符 | 估算 Token |
|---|---:|---:|---:|
| oldNavigation | 21 | 46,161 | 29,938 |
| oldReviewed | 32 | 83,657 | 55,833 |
| newResponse | 0 | 28,366 | 10,601 |
| newNavigation | 11 | 40,643 | 18,539 |
| newReviewed | 22 | 78,139 | 44,432 |
| newAll | 59 | 149,349 | 97,789 |

与旧同原文审阅相比，新同原文审阅的字符变化 -6.6%，估算 Token 变化 -20.4%；若展开全部候选文档，估算 Token 变化 75.1%。

| 问题 | 通过 | 原文命中 | 返回条目 | 警告 | 缺口 |
|---|---|---:|---:|---:|---:|
| tt | 是 | 1/1 | 6 | 2 | 0 |
| ks | 是 | 1/1 | 5 | 2 | 0 |
| batch | 是 | 1/1 | 6 | 2 | 0 |
| r3 | 是 | 1/1 | 6 | 1 | 0 |
| dashboard | 是 | 1/1 | 6 | 2 | 0 |
| top | 是 | 1/1 | 6 | 2 | 0 |
| material | 是 | 1/1 | 6 | 2 | 0 |
| ai | 是 | 1/1 | 6 | 2 | 0 |
| asset | 是 | 1/1 | 6 | 2 | 0 |
| cross | 是 | 2/2 | 6 | 2 | 1 |
| none | 是 | — | 0 | 1 | 2 |
<!-- benchmark:end -->
