# 回归后的当前总报告

用户入口为 `<条目>/04-测试报告/index.html`（程序用 `store.area(itemOrDir, 'reports', 'index.html')` 定位），同时提供 Markdown 和 JSON。下述 `.test-workbench/current-reports/` 保留状态事件与内部聚合；可读报告按[产物目录](output-layout.md)发布到本地 output，多个范围分别呈现，避免混加覆盖率。

每次正式执行生成 Run 报告时，`writeRunReport` 同步更新 `.test-workbench/current-reports/<分组哈希>/current.md` 和 `current.json`，并在本次 Run 目录写入 `current-report.json` 指向固定入口。局部回归只更新已完成尝试的用例，未执行项不覆盖旧结果；按尝试完成时间合并，重新导出旧 Run 不会回退状态。历史 Run 报告独立保留。

默认按任务分组。同一需求拆成多个任务时，执行前创建配置文件，明确完整用例清单和任务 ID，然后执行：

```powershell
node tools/current-report.js configure <配置.json>
```

配置字段为 `group`（固定需求标识）、`title`、`cases`（含 case_id、title、expected）、`task_ids` 和可选 `notes`。完整清单中无证据的项显示 NOT_RUN；禁止用本轮局部清单替换需求全量清单。后续任务需要再次登记 task_ids，历史绑定不删除。修改预期后重新 configure，旧证据与新预期不一致的项显示 NEEDS_RETEST，不能自动认定通过。跨任务绑定后以配置清单为准，Run 不修改需求清单。

用户更改口径、取消场景或降级精度检查后，先审阅规则、更新完整清单，再记录显式复核事件：

```powershell
node tools/current-report.js review <复核.json>
```

文件含 `group` 和 `event`。事件必须含 source、observed_at（ISO 时间）、evidence（file 和 sha256）及 cases。每项包含 case_id、expected_revision（使用模块导出的 expectedRevision 生成）、status、kind、actual。历史证据复核使用 kind=historical-evidence-review，通过状态 PASS_REEVALUATED；不冒充 live 执行。取消的场景在说明中记录；未覆盖的新预期保持 NEEDS_RETEST。证据不存在或哈希变化会拒绝写入。事件按内容去重保存，原始历史不改写。

回测交付前读取 Run 目录的 current-report.json，核对总报告中的本轮来源、剩余失败、待重测、未验证和测试数据保留状态。同步失败时报告生成报错，不能声称报告已更新。仅更新规则或手工执行不会自动触发 Run 出口，需要登记复核事件；没有真实证据不能补记通过。通知仍发送本轮 Run 报告，其返回值提供固定总报告入口。
