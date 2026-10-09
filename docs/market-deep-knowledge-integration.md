# Market 深度知识库接入结果

日期：2026-09-24。

## 已修复的断点

原来测试生成器仅读取本项目 `business-knowledge.yaml`，没有读取 `D:/Project/market/zhitou-knowledge-base` 正文。现已增加 `tools/deep-knowledge.js`，直接消费现有 `.harness/knowledge-base.json` 注册配置，以 Node 实现按需选择和正文读取，不启动外部模型，不执行知识库内命令，也不修改 market 下的知识文件。

实际链路：需求文字/变更文件 → 读取现有注册表 → 综合索引 + 最多3个主模块及依赖 → 读取全文并记录hash/源码快照SHA → 关联逐条用例的原文证据 → 生成业务计划及待核查项 → 执行前检查审核状态和断言绑定。

原有 `business-knowledge.yaml` 继续提供页面观察和系统信息。两份知识是互补输入，不再把源码扫描摘要与深度知识库混为一谈。

## 默认行为和兼容性

Market项目配置增加 `deep_knowledge_registry`，默认模式为 `business-knowledge-plan`。显式 `--mode` 优先，其次为输入中已识别的模式，再次为项目默认；历史输入的非模式描述字段不再被误当成执行模式。其他未配置知识注册表的项目不依赖 market 目录。

业务模式保留已有用例、动作和预期，补充知识引用；新增 `acceptanceCriteria` 可为字符串，或带 `id/title/expected/preconditions/steps` 的对象。每条明确验收条件形成一条草稿。没有验收条件且没有原始用例时返回 `needs-acceptance-criteria`，不从背景文档猜测期望结果。

旧 `knowledge-plan` 与 `atomic-plan` 可显式选择，旧模板逻辑仍保留，未宣称OPT-007全部完成。新模式的生成结果需要新的TestTask revision；不会修改历史任务和Run。

## 知识如何参与

- `metadata.deep_knowledge.documents` 保存实际读取的完整正文及hash，后续分析可直接读取同一份上下文。
- `cases[].metadata.knowledge_evidence` 保存相关段落、文件、行号和版本。
- `metadata.business_plan.review_points` 保存知识约束与风险的待核查条目，不加入已验收用例数量。
- 文本关联当前采用可复核的词项匹配，英文按词边界匹配，中文按二字片段召回；它不是语义理解或自动业务规则推理，仍可能有误召回。没有匹配片段不等于没有相关业务风险。
- 知识文件缺失直接报错；源码快照SHA不匹配或不可读取会告警。SHA检查仅针对注册表指向的快照，不能证明部署代码或原工作仓库一致。

## 执行前检查

新业务模式用例标记为 `business-rule-draft`。保留原actions也不能免除检查：需 `review_status: approved`，且 `assertion_bindings` 必须把当前 `requirement_id` 指向实际存在的 `expect-*` / `assert-*` 动作索引；原有动作契约校验仍执行。

该检查只验证明确的审核状态和结构绑定，不证明断言语义正确，不自动准备测试数据，不检查审核人身份。当前绑定入口仅支持上述显式断言动作；API/DB或专用compare动作的统一断言注册属于OPT-018后续范围。业务字段精确比对、防空数据和反例验证仍按OPT-019/020/021推进。

## 本地验证

```powershell
node tools/case-generator.js generate --input cases/generated/tapd-1166882899001024836.json --output .test-workbench/reports/market-deep-knowledge-plan-20260924.json --mode business-knowledge-plan
npm test
```

使用现有“投放过程管理”源用例验证读取与关联。原7条用例和已有动作保留，重新纳入业务审核/绑定流程；加载综合索引、market-admin、intelligent、market-opt、market-api正文。本次生成10条待核查项，不代表新增业务覆盖率。最终 `npm test` 为44/44通过。

本机运行返回4个模块源码快照SHA不可读取警告；文件正文与hash已读取成功，不把版本校验标记为通过。此次没有连接业务环境执行，也没有向外部服务发送知识正文。

回归测试覆盖主模块上限及依赖（含循环）、缺文件、版本告警、无规则不编造用例、原文行号、生成器实际加载、无断言拒绝以及已有动作不能绕过审核。
