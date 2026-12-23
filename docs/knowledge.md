# 统一业务知识入口

工作流 `next` 已提供建议，无需重复运行命令或另填审阅表。Codex、CodeBuddy、DSH 和其他本地代理从同一工作区读取。索引是路标，不改变“批创、管控、看板、其他”的业务归属，亦不改变验收依据。

```powershell
npm run knowledge -- index
npm run knowledge -- search --query "快手素材管控"
npm run knowledge -- search --query "头条管控" --module control --media bytedance --business-line cltmain --feature datacontrol
npm run knowledge -- search --query "看板小时" --type history --limit 3
npm run knowledge -- context --workflow <workflow.json> --stage preparation
npm run knowledge -- context --query "AI问数与看板对账" --stage design
npm run knowledge -- validate
```

原 `build / refresh / status` 仍负责源码和页面快照。工作流用标题、目标和已核验的各篇完整正文在本地匹配，不回显原文。`--stage` 默认 analysis，工作流自动随阶段切换。`search` 默认十条，阶段包默认六条，`--limit` 1–50。过滤条件可逗号分隔。多媒体按明确的模块关联优先分配专属资料，`media:[]` 是未限定媒体的参考，仍须核对 `excludeMedia`。`gaps` 表示当前范围未找到适用资料，`warnings` 中的 limit 表示已有资料未展示。都不阻塞需求分析；歧义、否定或隐含关联由 Agent 按原文、页面等证据纠正，可独立补查，不跨媒体套用。

## 两阶段：先找候选，再由当前 Agent 关联场景

`mode:candidate` 是本地全文与词典召回，不解析否定、连接词或指代，也不限定最终范围。多个模块和多个媒体同时出现时先给共用方法。按实际需求理解在 `rules-init` 的同一清单内填写可选 `business_context`，不另建事实库、不新增模型调用。每个独立媒体/动作组合一项；不测的业务不建正向场景。示例：

```json
{"scenarios":[
  {"id":"K","module":"control","media":"kuaishou","basis":"explicit","evidence_refs":["doc:1"]},
  {"id":"B","module":"batch-creation","media":"kuaishou","basis":"explicit","evidence_refs":["doc:1"]},
  {"id":"D","module":"dashboard","media":"bytedance","basis":"explicit","evidence_refs":["doc:1"]}
],"uncertainties":["看板指标待核实"],"knowledge_gaps":[]}
```

`basis` 为 explicit（须引用）、inferred 或 unknown。`doc:1` 指清单 documents 第一项，`rule:A` 和 `review:R` 对应现有规则和审阅项 ID。`business_line`、`features`、`objects`、`actions`、`excluded_actions`、`rule_ids` 为可选数组。未知留空，动作不能同时要求和禁止；推断与事实分开。按[能力声明](runtime/capability-index.md)使用标准标签，未知业务可用新模块名。严禁把场景当作授权、规则确认或已读证明。

```powershell
npm run knowledge -- context --context <rules.json> --stage design
npm run knowledge -- search --context <scenarios.json> --query "分时" --limit 4
npm run agent -- revise-context --workflow <workflow.json> --file <delta.json>
```

登记后 `next.knowledge_context` 和委托包直接复用 `structured` 场景、摘要和引用。独立查询可给裸场景对象，只检查结构；用规则清单时还核对引用成员。`items[].scenarios` 标明适用场景，默认共用六条，不逐场景扩张。未关联规则的场景保留，已关联的按委托用例筛选。Skill 与方法可组合、舍弃或补充，无匹配时直接依据需求设计。

仅在有修正时用增量命令：`{"reason":"核对来源后补充对象","evidence_refs":["doc:1"],"scenarios":[{"id":"K","module":"control","media":"kuaishou","objects":["project"],"basis":"inferred","evidence_refs":["doc:1"]}]}`。同 ID 完整替换，新增 ID 追加，`remove` 列出移除 ID。工作流保存差量、原因和证据引用；返回 `impact` 供复核关联规则、依赖和用例，未关联部分需 Agent 判断。未改已封存规则、任务和 Run；实际预期或授权变化必须按原有流程更新证据及受影响设计、重新绑定预检，不得据差量继续执行已变化的动作。新规则清单登记后使用其中最新场景，旧差量随原登记归档。

## 能力与缺口

|业务测试入口|优先展开|不可据此确认|
|---|---|---|
|[control-testing](../skills/control-testing/SKILL.md)|字节 DataControl、快手免费短剧、自动暂停删除分别匹配；四类配方，指定规则触发及预估 ROI 刷新|快手渠道全链路、素材维度或其他媒体不沿用广告组口径|
|[batch-creation-testing](../skills/batch-creation-testing/SKILL.md)|[入口、对象、拆分与分配](business-knowledge/batch-creation/README.md)、[快手手动及自动剧单](business-knowledge/batch-creation/kuaishou.md)、广点通短剧、智擎圈选、逐对象核对与优质素材配方|无通用提交工具；预览可能写入，圈选不证明创建；快手静态资料不证明部署与媒体结果|
|[dashboard-testing](../skills/dashboard-testing/SKILL.md)|日与小时、关键行为、TOP10；项目书名和关键行为样本|报表输入不证明上游采集正确；无专用触发器|
|[material-testing](../skills/material-testing/SKILL.md)|外采审核、上传、推送、三方素材与排行榜；上传工具|审核分配规则、榜单所有筛选尚不完整|
|[asset-testing](../skills/asset-testing/SKILL.md)|账户授权、APP 导入、书单上传和同步工具|授权、关联、保存和最终投放分开验证|
|[ai-testing](../skills/ai-testing/SKILL.md)|问数矩阵、独立基准、Trace、Judge 和人工校准|没有通用造数配方或目录内专用触发工具；不随包分发本机评测环境|

例：快手素材管控 → 管控技能、快手范围资料、配方和触发指南，仅供查找相邻能力；缺素材维度证据时不得按广告组执行。R3 素材起量从看板进入仍属批创。问数对账可同时推荐 AI 和看板技能。

## 从检索到使用

- **L0**：[全局约束](../AGENTS.md)、[业务目录](business-knowledge/README.md) 和通用技能决定授权、独立预期、证据、恢复及交付。
- **L1**：先看 `skills / scope / gaps / warnings` 与条目摘要。按名称、关键词、别名、中文二元片段、英文词、标题及正文命中排序；已确认、当前阶段及关联链接加权。命中理由不作为规则。`source` 缺省即 `path`；`version` 为内容摘要或原库版本。历史条目只指向脱敏模板。
- **L2**：分析看定义、差异和规则，design 看等价类、边界、[模板](case-templates/README.md)和经验，preparation 看[配方](test-data/README.md)、必要关联与清理，page 看入口和控件，execution 以任务包已审阅步骤、预期和停止条件为准，diagnosis 按故障补读。仅展开适用的 references 和原文章节；`search.related` 双向追踪当前范围内的链接。
- **L3**：必要时查完整原文、原始证据、[代码辅助](runtime/code-assisted-testing.md)或专项诊断。[委托包](runtime/execution-agents.md)内 `reviewed_conclusions` 仅复用本轮已核验来源。知识变更时刷新建议，不能修改已封存任务、旧报告或重放操作。

经验和模板分开：[经验闭环](experience-workflow.md)管理候选、版本、发布、冲突和采用反馈；没有范围和证据不能自动升级。已审阅用例按本机注册需求读取最新非空主清单，仅将通过逐例检查的方法标签映射到模板。优化同需求仍按[完整基线](generation-review.md)增补保号，跨需求不继承旧预期、数据、定位器或执行状态。

## 维护与自检

自动采集业务知识、配方、模板、Skills 的 Markdown，选择性收录通用运行方法、代码分析与工具目录；不抓取本机源码、原始需求归档或运行证据。每个源文件保留在原位置，路径即默认唯一 ID。工具以 `ops-tools/catalog.json` 为准并校验指南与实现。用相对链接维护关系；明确的独有标签可在原 Markdown 用单行注释补充（示例仅供格式说明）：

```text
<!-- knowledge: {"id":"example-only","aliases":["示例别名"],"media":["kuaishou"],"lines":["syhplay"],"features":["datacontrol"],"objects":["示例对象"],"exclude":["排除词"],"source":"同文来源小节","verified":"2026-12-01","confirmed":false} -->
```

`summary` 可覆盖首段。已被历史证据引用的文件用 `tools/knowledge/scope.js` 的 annotations 旁注，不改原文。审阅确认须有来源及匹配的 `reviewHash`（去 BOM、CRLF 转 LF，内联时将该字段的摘要置空再算 SHA256），`confirmed:false` 仅记录来源版本。原文变动降为待复核，不用旧值判冲突。`invalid:true` 或有真实期限的 `expires` 到期不推荐，不人为设置期限。可比较的陈述加 `claim:{"key":"同一口径键","value":"版本值"}`；模块、媒体、业务线、功能、对象和排除范围一致才比较。`validate.rules` 分列结构化规则的状态和待复核来源；`issues` 另列经验失效、缺来源、长期未复核、敏感内容等。未结构化的自然语言矛盾仍需人工核实。提示不是验收失败，不自动改源。

旁注的审阅摘要绑定相对路径、规范化正文摘要、推导范围及除 reviewHash 本身以外的旁注（含规则值、来源及排除项）。变动后不能直接重算摘要冒充审阅。`.test-workbench/knowledge/` 保存带摘要的本地索引和按场景分隔的阶段包。自动检查文件状态、路径、旁注、代码、候选范围的依赖版本与过期状态；损坏后重建，必要时 `index --force`。不要上传缓存、凭证、账号、业务 ID 或执行证据。源码工作区可运行 `node scripts/knowledge-benchmark.cjs` 复测候选阅读预算。

### 结构化对象和动作

场景优先用 `project`（项目）、`ad_group`（广告组）、`campaign`（广告计划）、`filter`（筛选）、`notify`（发送通知）等标准标签。知识检索与能力匹配按 `tools/knowledge/scope.js` 中明确列出的整词别名对齐；原始记录和未知标签保留。动作和排除动作使用同一套映射，冲突须先澄清。业务线放在 `business_line`，不要用功能标签代替。
