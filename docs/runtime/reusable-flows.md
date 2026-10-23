# 复用操作流程

用例显式引用流程补齐导航和参数输入，独立业务断言仍须本例绑定。项目入口为 `projects/market-system/reusable-flows.json`，通用加载器为 `tools/reusable-flow.js`。

```json
{
  "target_system": "dasheng",
  "flow_library": "projects/market-system/reusable-flows.json",
  "flow_ref": {
    "id": "drama-report-query",
    "params": {
      "date_range": ["2026-10-13", "2026-10-13"],
      "book_id": "41000000561"
    }
  }
}
```

日期和短剧必须有本次任务准备的数据。流程不借用旧造数或历史PASS；须在流程动作之后指定 `metadata.assertion_bindings`。

来源文件和Run由SHA256固定，要求来源真实通过且清理完成。证据删除、版本变化、错系统、缺参数或重复流程会使补全停止；参数仅替换声明的字段，不从标题猜路径。已有步骤和动作不会被自动覆盖。

2026-10-14清理旧过程管理用例后，相关页面及流程须使用本轮有效执行证据，见[本轮结果](../requirements/process-management-20261013/execution.md)及该目录中的 `flow-proof.json`。旧示例和备份已删除。

操作流程完成不代表业务通过，也不会自动连接业务知识库。
