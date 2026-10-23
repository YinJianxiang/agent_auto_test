# 导航可靠性与回归测试方案

## 执行契约

新用例将动作标记为连续的 `phase: navigation` 和 `phase: business`。执行器在两者之间强制运行 `metadata.page_ready`，不再由手填步骤数量决定门禁位置。page_ready 至少同时包含路由和独立页面标志，默认在 10 秒内等待所有条件连续成立 500 毫秒，之后每个业务动作前再次核对页面身份。

页面标志应是稳定的激活页签、页标题区域、页面容器或应用初始化完成标志；不要把待测控件作为唯一身份标志。稳定窗口只是一项有界检测，不能保证任意晚到的前端跳转；实际应用应提供可靠的初始化完成标志。多页面业务场景应拆成独立页面用例，或在支持多段门禁前继续按旧场景单独审阅。

```json
{
  "actions": [
    {"action":"goto","url":"https://test.example/","phase":"navigation"},
    {"action":"click","selector":"#create-menu","phase":"navigation"},
    {"action":"expect-visible","selector":"#miniapp-filter","phase":"business"}
  ],
  "metadata": {
    "page_ready": {
      "timeout_ms":10000,
      "stable_ms":500,
      "checks":[
        {"id":"route","kind":"route","expected":"/#create"},
        {"id":"identity","kind":"visible","selector":"#create-page"}
      ]
    }
  }
}
```

旧用例保留兼容入口。存在 context_requirements 时，如果 preflight_action_count 把 expect-visible/expect-text 等断言包括进导航前缀，校验自动提前到第一个这样的断言之前。旧路由检查仍需迁移为独立页面标志，不能把兼容行为当成新绑定验收。无上下文契约的历史用例不自动获得新门禁。

## 从观察绑定正式用例

先真实观察并保存菜单导航、独立页面标志、DOM/截图证据，再编写观察记录：

```json
{
  "actions":[{"action":"goto","url":"https://test.example/"},{"action":"click","selector":"#create-menu"}],
  "checks":[{"id":"route","kind":"route","expected":"/#create"},{"id":"identity","kind":"visible","selector":"#create-page"}],
  "evidence":[{"file":"observed-dom.json","sha256":"实际文件SHA256，不含sha256前缀"}],
  "review":{"reviewer":"实际审阅者","reason":"核对菜单动作、目标页和独立标志的依据"}
}
```

观察记录不是框架自动认证的事实，Agent 必须依据真实证据审阅，不能凭空填充。它让后续改动可检测，不能替代首次真实验证。

`cases bind` 的每个 entry 新增 `navigation`：

```json
{
  "navigation": {
    "actions":[{"action":"goto","url":"https://test.example/"},{"action":"click","selector":"#create-menu"}],
    "page_ready":{"checks":[{"id":"route","kind":"route","expected":"/#create"},{"id":"identity","kind":"visible","selector":"#create-page"}]},
    "observation":{"file":"项目内观察记录.json","sha256":"实际文件SHA256"}
  },
  "actions":[{"action":"expect-visible","selector":"#miniapp-filter"}],
  "verification":{"level":"business","bindings":[{"rule_id":"FILTER","assertion_indices":[0]}]}
}
```

上例只展示新字段，完整规则绑定仍需原有 scope、review、独立 oracle 等字段。assertion_indices/sample_indices 对应 entry.actions 的业务步骤，从零开始；绑定器自动加上导航偏移。导航动作与检查项必须与观察记录一致，证据、记录或动作变化会阻止预检和执行。首次通过 cases bind 绑定 HTTP 页面或交互动作时要求提供 navigation。本地 data: 演示和 API-only 用例保留原入口。

## 结果与失败证据

失败阶段包括 navigation、page-ready、business、cleanup；历史用例保留 action。导航/页面门禁失败表示业务未验证。只有实际失败的步骤属于规则绑定的 assertion_indices，才计为该用例的业务断言失败；业务步骤失败仍需诊断，不自动宣称产品缺陷。

失败时自动保存原有截图和 `.failure.json`：包含时间、最终 URL、最多 100 条主 frame 路由记录及净化 DOM。URL 删除认证字段、查询参数；DOM 删除脚本、表单值、密码框及非白名单属性，不保存 cookies、storage、请求头。可见业务文字与独立截图仍可能含内部数据，按本地执行证据保存，不进入发布包。采集失败不覆盖原执行错误。

## 自动回归

```powershell
node --test test/navigation-guard.test.js test/navigation-binding.test.js test/context-preflight.test.js test/business-verification.test.js test/requirement-understanding.test.js
npm test
```

| 场景 | 检查点 | 预期 |
|---|---|---|
| URL 短暂匹配后重定向看板 | 业务动作数、失败阶段、最终 URL | 页面门禁失败；业务步骤不执行 |
| 页面异步加载 | 延迟出现独立标志 | 在超时内等待，随后业务验证通过 |
| 正确页面缺待测控件 | 独立标志存在、业务断言失败 | business 阶段 FAIL，保留真实差异 |
| 登录失效或无权限页 | 路由/页面标志不符合 | 页面门禁失败，不判业务缺陷 |
| 菜单改成直接路由 | 冻结动作与观察记录不一致 | 静态检查拒绝，必须重新观察绑定 |
| 证据或发布引擎被替换 | SHA256 不匹配 | 预检/doctor/执行拒绝 |
| 旧前缀包含业务断言 | 门禁边界 | 校验提前到断言之前 |
| 新绑定追加导航 | 独立断言索引 | 自动偏移，仍对应原业务断言 |

## DeepSeek 客户端验收

重新打包并解压到新目录，运行 setup.cmd 与 doctor，核对 release-version 的 engine_revision。不要覆盖旧 trial 和失败 Run。选择新目录为客户端工作区，先完成本地 demo，再在实际系统用只读权限重新观察“广告创建→标准投放-新媒体”，保存导航观察证据、独立标志和新绑定，用新 TestTask/Run 执行。目标是正确到页、枚举确实断言、证据完整、报告分类准确。

登录失效/权限不足的真实验证使用专用测试账号或隔离会话；不得改动共享账号权限或自动重放创建动作。本地合成回归通过不表示 DeepSeek 客户端、真实 SPA 初始化或完整需求验收已通过。
