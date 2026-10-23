# Agent接入流程验证

## 改动

新增项目内Agent操作技能、阶段入口及操作说明，统一使用`npm run agent -- init/next/record/preflight/execute`。返回结构化阶段、缺口、参数数组及下一步；Agent继续负责语义理解、页面观察、数据准备与失败诊断，不内置第二个模型客户端。

登记会核对真实来源、规则、用例、绑定、任务、Run及诊断的版本关系。前序变更使下游引用失效并保留登记快照。预检检查逐项可执行性，不能仅看底层dry-run退出0。执行沿用原有执行器，写入分发标记和流程锁，未完成执行不自动重放。诊断要求覆盖所选用例并引用当前Run的存在且匹配哈希的证据。

## 验证结果

- 69项相关测试通过；最终初始化锁调整后，8项流程测试再次通过。
- 试用目录真实Chromium正常路径通过：规则、绑定、任务、预检、执行、报告和诊断形成完整链路。
- 试用目录故意错误路径保留FAIL。预检前执行被拒绝；执行结束后再次执行被拒绝，尝试数仍为1；空诊断不能完成流程。
- 独立ZIP解压到系统临时目录，单独npm ci后，上述正常和故意失败两条路径均通过，未依赖原项目node_modules。
- 试用目录doctor通过，原有.env及项目配置哈希保持不变。既有业务用例、执行证据及通用执行器没有改写。

正常路径的自检结果为PASS，实际合成用例结果为PASS；故意失败路径的自检结果也为PASS，但实际合成用例结果仍为FAIL。此区分用于防止将“流程验证成功”误报成“业务断言通过”。

## 证据

试用目录根：`D:/Project/agent-auto-test-trial-20261019/agent-auto-test-1792417591393`

- 正常：`.test-workbench/agent-workflow-smoke/1792468616738-11956/verification.json`
- 正常Run：`.test-workbench/runs/RUN-20261020035703-8e764c/run.yaml`
- 故意失败：`.test-workbench/agent-workflow-smoke/1792468616812-35432/verification.json`
- 失败Run及报告：`.test-workbench/runs/RUN-20261020035703-396ce8/`
- 发布包：`.artifacts/releases/agent-auto-test-1792468577964.zip`及同名`.sha256`

## 尚未验收

没有在DeepSeek Harness UI内调用真实模型完成自主测试。本次自检使用固定本地合成需求与动作，证明CLI、证据门禁和浏览器链路可用，不能证明模型能理解任意需求、自动选择正确定位器或解释所有故障。

客户端真实验收提示词已写入发布包DEEPSEEK-QUICKSTART.md。客户端需允许本地命令、文件访问，以及适用的图片查看能力。缺少这些能力时应明确报告影响，不以本地自检代替客户端验收。
