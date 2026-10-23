# 业务规则与页面定位分开保存

本轮完成 OPT-042。知识库继续保留；需求决定“应该是什么结果”，页面索引提供“在哪里操作”的参考。页面已定位不代表用例可执行，也不代表业务验证通过。

## 使用方式

用例源的 `metadata.page_ref` 指定 `{ "page_id": "bytedance-process-report" }`，目标系统为 `dasheng`。单条用例的 `metadata.page_ref` 可以覆盖源文件配置。

```powershell
node tools/case-generator.js generate --input .test-workbench/page-binding-demo/input.json --output .test-workbench/page-binding-demo/cases.json --page-index projects/market-system/page-index.json
```

也可以通过源文件的 `metadata.page_index` 配置索引路径。未配置时保持原生成流程。

索引结构如下，证据文件的相对路径以项目根目录为基准，sha256 为文件实际摘要：

```json
{
  "pages": [{
    "page_id": "report",
    "system": "dasheng",
    "route": "/verified-report-route",
    "menu_path": [],
    "controls": [],
    "evidence": [{ "file": "path/to/observation.json", "sha256": "实际文件摘要" }]
  }]
}
```

生成结果在每条用例的 `metadata.navigation_evidence` 中保存定位结果，可读用例表单独展示定位参考。它不会覆盖 `expected`、`steps` 或 `actions`。

| 状态 | 含义 |
|---|---|
| located | 系统和页面标识唯一匹配，证据文件摘要一致 |
| missing-page-reference | 没有明确页面标识 |
| unknown-system | 目标系统不明确 |
| page-not-found | 指定系统下未找到页面 |
| ambiguous-page | 同一系统下出现重复页面标识 |
| missing-page-evidence | 缺少路由或证据 |
| stale-page-evidence | 证据不存在、摘要缺失或文件发生变化 |

缺项会展示在待补信息中，不借用其他系统的页面，也不默认选择第一条页面。该检查发生在生成时；文件摘要一致只说明本地证据未变，不说明当前部署的页面未变。这不是新增的执行门禁。

## 本次验证与边界

- 通用实现位于 `tools/page-binding.js`，不依赖某个业务需求的字段。
- Market 示例索引的路由来自历史 Run `RUN-20261010033855-3ac517` 对应的冻结用例，并保存 Run 与用例文件摘要。菜单路径和控件尚无相应整理证据，留空。
- 12 条需求规则生成后均关联该页面，原预期保留，动作仍为空。此结果仅验证生成和关联机制，不代表 12 条规则已执行通过。
- 全量测试 103/103 通过，新增测试覆盖跨系统误用、页面歧义、缺少页面标识、证据变化、保留预期及空步骤。
- 自动补齐操作步骤、旧知识消费链的全面迁移、页面在线刷新仍未完成，不计入本项完成范围。
