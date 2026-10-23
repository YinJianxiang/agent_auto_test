# 业务阶段覆盖与排除范围

新建 Agent 工作流为 v3：evidence → knowledge → scope → rules → cases → bound → task → run → diagnosis → feedback。
scope 是任务级完整性契约，独立于已生成用例数量。Agent 阅读需求及业务知识后明确选择 profile，不按关键词自动推断业务。

`batch-creation` 固定要求 configuration（配置）、submission（提交）、batch-result（批次结果）、media-verification（媒体实际产物核验）。
`custom` 用于其他业务，必须明确列出适用阶段及审阅理由；不能为了跳过批创门禁而改成 custom。业务类型选择及原话语义仍由 Agent 负责，结构检查不等于语义正确。

## 范围登记

保存本地 `business-scope.json`，sources 必须引用本工作流 evidence 的文件与当前 SHA256。批创还必须引用实际阅读的 `docs/business-knowledge/batch-creation-testing.md` 及其 SHA256。来源变更后重新审阅登记，旧下游产物会失效。

```json
{
  "version": 1,
  "profile": "batch-creation",
  "review": {"reviewer": "实际审阅者", "reason": "当前需求的手动与半自动批创均需创建及媒体核验"},
  "sources": [
    {"file": "本地需求证据.json", "sha256": "真实文件哈希"},
    {"file": "docs/business-knowledge/batch-creation-testing.md", "sha256": "真实文件哈希"}
  ],
  "stages": [
    {"id": "configuration", "disposition": "required"},
    {"id": "submission", "disposition": "required"},
    {"id": "batch-result", "disposition": "required"},
    {"id": "media-verification", "disposition": "required"}
  ],
  "rule_exclusions": []
}
```

运行 `npm run agent -- record --workflow <workflow.json> --stage scope --file <business-scope.json>`。

## 用例采用关系

登记 cases 之前，为各阶段保留具体设计步骤，在每个相关用例的 `metadata.business_coverage` 中填写采用关系：

```json
[{"stage_id":"media-verification","status":"blocked","application":"通过本次批次产生的媒体项目ID进入详情，将预算、出价和小程序与创建前独立预期逐项比较","step_ids":["MEDIA-DETAIL","MEDIA-COMPARE"],"blocked_reason":"当前媒体登录态不可用"}]
```

step_ids 必须对应本用例 test_design.steps 中有独立 expected 的步骤。就绪设计使用 planned，无需 blocked_reason。映射纳入 design_revision；应在设计审阅和绑定之前填写。绑定文件保留完整用例集，包括未绑定的阻塞草稿。任务只选择就绪且已绑定的用例，不能选择 business_coverage.status=blocked 的用例。

缺资源不等于排除：先写具体步骤及独立预期，保留草稿和 blocked_reason。创建结果等运行中产生的资源也应在设计中说明依赖。覆盖门禁不代替现有设计、资源和绑定门禁；缺失资源不得伪造 ready。

登记 cases/bound 时缺任一必需阶段即报 BUSINESS_COVERAGE_GAPS。next/preflight/execute 继续检查；有问题不能通过已存历史状态绕过。business_coverage 输出各阶段用例、阻塞用例及当前任务选中用例，requirement_complete 始终不由设计映射推定为 true。COMPLETE 仍仅表示当前登记 Run 完成，其余未选和阻塞范围必须报告。

## 排除项精确对应用户指导

用户原话保存于本地指导 JSON：speaker=user、message_id、text；增加经 Agent 审阅的 exclusions 数组，每项为 `{profile,kind,id}`，kind 为 stage 或 rule。不可把“资产 Excel 不验证”解释成排除 submission 或 media-verification。

范围中被排除阶段使用 disposition=excluded 和 exclusion；规则排除放在 rule_exclusions。每个 exclusion 包含指导文件的 file、sha256 和原文 quote。例如仅排除规则 ASSET-EXCEL：

```json
{"id":"ASSET-EXCEL","exclusion":{"file":"本地指导.json","sha256":"真实文件哈希","quote":"不验证"}}
```

指导中对应项必须是 `{ "profile":"batch-creation", "kind":"rule", "id":"ASSET-EXCEL" }`。不能用规则排除授权阶段排除，也不能自动扩展到依赖规则。rules.open_questions 中 excluded 项的每个 rule_id 都必须在范围中逐项登记。文件哈希和原文片段会检查，但工具不能证明 Agent 对聊天的转录和语义解释绝对正确，仍须真实审阅。

## 兼容与边界

既有 v1/v2 工作流保留，next 明确显示 business_coverage_gate=legacy-not-enforced；不得将旧工作流声称为已通过新门禁。需要采用新门禁时 init 新 v3 工作流，按顺序重新登记既有证据及审阅后的新范围，不改写历史 Run 或重放创建动作。新范围登记不会自动授权外部写入。

该门禁作用于 agent 工作流；独立底层生成/执行 CLI 仍可用于调试，不能将绕过工作流的结果称为 v3 验收。业务阶段齐全也不等于入口、男女频、出价方式等组合充分，仍需风险分析和场景矩阵。优先设计完整链路，再展开必要字段组合。
