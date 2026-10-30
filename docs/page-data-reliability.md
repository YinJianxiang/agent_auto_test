# 页面绑定与业务数据生命周期

本次提供可选的框架能力，旧用例继续使用原动作。实际业务用例必须显式绑定，不能把本地模拟通过当成小说业务或巨量平台验收通过。

## 页面字段绑定

将业务字段集中维护为 JSON 或 YAML：

```json
{
  "schema_version": 1,
  "page": {
    "url": "https://test.example/project",
    "operator": "equals",
    "landmarks": [{"role":"heading","name":"项目","exact":true}]
  },
  "controls": {
    "daily_budget": {
      "type": "number",
      "selector": {"testid":"daily-budget"},
      "alternatives": []
    }
  }
}
```

示例地址、字段及 testid 不代表真实网站，需检查实际页面后填写。动作的 selector 使用 `{catalog:"项目内相对路径",revision:"sha256:文件哈希",field:"daily_budget"}`。文件变化会使旧绑定失效；执行前还检查页面 URL、可选页面标志、元素唯一性和操作所需启用状态。

备选定位器格式为 `{selector:{...},review:{reviewer:"审阅人",reason:"仍为同一业务字段的依据"}}`。仅缺失或不可见时尝试已审阅备选；重复匹配、禁用直接阻塞，不选择第一个元素。绑定不允许 index 或 repeat 多次提交。不在操作异常后重新点击，也不自行生成新定位器。页面标志检查不等于完整前端版本识别。

基础 selector 现在支持 `{testid:"..."}`，以及 `{frame:"iframe 的唯一选择器",testid:"..."}`；嵌套 iframe 可通过定位器模块逐层适配。上传动作：`{action:"upload",selector:{testid:"file"},files:["项目内文件"]}`，需要 ui-write 和 file-read 授权。Playwright fill 可用于其支持的 contenteditable；特定富文本编辑器、虚拟列表和树组件仍需实际适配。

## 异步任务等待

```json
{"action":"wait-for-state","selector":"#creation-status","success":["创建成功"],"pending":["创建中","排队中"],"failure":["创建失败"],"timeout":300000,"interval_ms":1000}
```

只读取唯一状态元素，默认最多等待五分钟；显式失败立即结束，未知状态、认证或定位异常不能当成创建中。可用 attribute 读取状态属性。结果包含有限的状态采样，失败时进入执行证据。等待成功后仍须独立核对实际项目配置。当前动作不负责数据库、WebSocket 或接口轮询，不会重复提交创建。

## 数据准备与隔离

业务造数先满足[接近业务实际的数据质量约束](runtime/business-like-test-data.md)。租约隔离只解决归属和清理，不能证明账号有效、关联完整或读取端可见。模拟项目使用有效隔离账号和同类型母本；字段格式、关联及读取端失败时先阻断业务动作。

继续复用现有 data_fixtures：按依赖顺序插入、使用生成 ID 引用、回读校验、checks 检查及逆序清理。重复业务键触发回滚，不覆盖已有数据。fixture_policy.tables 中可设置 tenant_column 和 tenant_value，要求每行明确匹配该租户，检查发生在数据库连接之前。租户授权和关联完整性仍依赖业务定义，单列检查不是完整多租户权限验证。

## 业务创建记录

为 api-request POST 动作增加 `created_resource:{kind:"internal-batch",id_path:"data.batch_id"}`。框架在请求前保存创建意图，成功响应后在业务断言前保存返回 ID。网络中断、缺 ID 或不确定响应保留为待核实，不自动重发或按失败删除未知对象。

业务环境必须明确配置 business_resources：

```json
{
  "environment": "test",
  "mode": "cleanup",
  "kinds": ["internal-batch"],
  "adapter_file": "项目内已核实的清理适配器.cjs",
  "adapter_revision": "sha256:适配器文件哈希"
}
```

适配器必须实现 `inspect({resource,owner,environment})` 和 `remove({resource,owner,environment})`。inspect 返回 `{exists:false}` 或 `{exists:true,owner:{run_id,case_id,attempt_id}}`。查不到与权限错误必须区分。remove 必须在服务端按 ID 和归属条件原子删除或执行同等约束，不可按剧名、日期等模糊条件删除，也不可级联删除范围外的媒体资产。

框架在删除前检查真实归属，删除后再次 inspect 确认不存在；按创建逆序执行。owner 在 `${RESULT:__resource_owner.run_id}`、case_id、attempt_id 中可引用，应由业务适配器将这些信息与本轮批次建立可核实的对应关系，不能照抄传入 owner 冒充归属查询。

清理范围只包含动作声明的 kind 和本轮返回的 ID。内部创建记录与媒体项目使用不同 kind，不会因为内部记录清理而默认删除媒体项目。`mode:"preserve"` 时仅记录并保留现场，不调用删除；报告明确显示遗留记录。缺少真实业务适配器时禁止启用 cleanup，不提供假实现来绕过归属验证。

清理在测试步骤结束后执行，业务断言失败也尝试清理。证据、截图、资源清单和历史报告保留。清理失败与原始断言失败分别展示；创建结果未知时需要先核实。这里不支持回滚既有业务数据的修改，也未自动接入旧的 UI 创建广告脚本。

恢复命令：

```text
npm run resources -- status <run.yaml> <resources.json>
npm run resources -- recover <run.yaml> <resources.json>
```

恢复检查 Run 和尝试归属、当前任务与 Run 的 api-write 授权、适配器版本及存活进程锁。仅重新核实和清理已记录对象，不重放创建，不修改历史测试结论；另写恢复回执。已完成清理可重复核验，未知创建 ID 不能自动恢复。历史报告仍保留当时状态，应结合恢复回执查看。

## 本地验收

`npm run reliability:smoke` 使用本机临时 HTTP 服务和真实 Chromium，验证字段绑定、上传、异步等待、创建后断言、断言失败后的清理、保留现场及不动已有记录。另有清理失败负例，检查报告报错、显式恢复命令和历史结论保留。不会访问配置中的业务网站。其 FAIL / ERROR 负例为有意制造，只有负例结果及清理或恢复均符合预期，整体自检才通过。

仍待按实际页面和业务补充：虚拟滚动、复杂树、专用富文本编辑器、业务数据模板、脱敏数据生成、既有数据回滚，以及小说 UI 创建链路的真实归属与删除适配器。
