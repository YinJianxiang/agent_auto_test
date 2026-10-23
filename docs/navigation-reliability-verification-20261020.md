# 导航可靠性修改验证记录

本次根据已保存 Run 暴露的“观察走菜单、执行改直达、URL 短暂匹配、前置错误被计为业务失败”模式修改通用框架。没有重放实际广告业务，也没有覆盖旧试用目录、旧 Run 或诊断。

## 已实现

- 新绑定通过 navigation 观察记录冻结菜单动作、独立页面标志及证据哈希，动作更换或证据变化后拒绝执行。绑定器自动偏移业务断言和样本索引。
- 新动作以 navigation/business 划分，执行器在边界强制等待 page_ready，后续业务步骤前重新检查身份。旧前缀错误包含业务断言时提前运行上下文门禁。
- 失败保留执行阶段及 URL、净化 DOM、路由记录和截图；报告及 Allure 包含诊断证据。
- 导航/页面前置失败的业务结论为 unverified；失败步骤确属规则绑定断言才记业务 failed。
- doctor 和执行入口核对发布引擎文件，显示实际 engine_revision。

## 实际结果

| 检查 | 结果 | 记录 |
|---|---|---|
| 修改前本地浏览器复现 | 3 项中 2 项失败，捕获错页误判及缺阶段分类 | test/navigation-guard.test.js 首轮执行 |
| 最终 npm test | 202/202 通过 | .test-workbench/navigation-regression-final.log |
| ZIP 仓库外安装及 doctor | ready=true | 新试用目录 doctor-result.json |
| 独立包 agent:navigation-smoke | 4/4 通过 | 新试用目录 navigation-smoke.log |
| 独立包 agent:smoke | PASS，实际 Chromium，阻止未预检执行和重复执行 | 新试用目录 agent-smoke.log |
| 独立包 agent:failure-smoke | 自检 PASS，实际用例 FAIL 保留，重复执行被阻止 | 新试用目录 agent-failure-smoke.log |

发布 ZIP：`.artifacts/releases/agent-auto-test-1792476075135.zip`。

SHA256：`7FD5526169629B59A29CC77454E65B82AD111441D0C60C44AE053DE2D60F4F82`。

已安装工作区：`D:/Project/agent-auto-test-trial-20261020-navigation/agent-auto-test-1792476075135`。

engine_revision：`sha256:6fd1d90272edf5370de3d77db58e3f8f7877868ec6ccea9b994273b3ea14760a`。

详细场景、命令、预期和客户端步骤见[测试方案](navigation-reliability.md)。

## 未验证与边界

DeepSeek UI 自主决策和实际系统新导航尚未验收。观察证据的语义真实性由审阅者负责，哈希仅防止记录之后被静默替换。稳定窗口不能代替应用初始化完成信号；实际项目仍需可靠独立标志。历史无上下文契约用例不会自动获得新门禁。新门禁按单页面场景工作；多页面场景需拆分审阅。失败 DOM 已过滤表单值和活动内容，可见业务文字及截图仍按内部本地证据管理。现有 xlsx 依赖风险未在本次改动中处理。
