# 结构化测试方案修改与验收记录

## 本次实现

正式规则生成用例包含待补的test_design，Agent在生成阶段提供目标、前提、对象、输入、完成条件、独立预期、证据与停止条件。新增cases design命令，在不覆盖原草稿的情况下审核生成详细方案；设计未就绪时工作流返回design阶段。

cases bind新增step_bindings：每步映射实际动作与断言，导航与业务索引自动偏移；漏绑、重复、乱序、超出允许动作以及规则断言未对应设计步骤时拒绝。设计变化进入设计/用例revision，原动作证据不能用于新的设计。

Run和Markdown报告新增设计步骤结果，区分passed、failed、blocked和not-verified，关联动作索引和步骤证据。历史无结构化方案的用例保留兼容，不宣称已通过新设计检查。

## 自动测试

- `node --test test/test-design.test.js test/requirement-understanding.test.js`：21/21通过。
- 最终`npm test`：220/220通过，日志`.test-workbench/test-design-full-final.log`。
- 实际Chromium双步骤测试：全部通过时两个步骤passed；首步失败时该步failed、后续not-verified；Run及报告均保存实际结果。
- 生成、cases design、cases bind、任务、Run、实际浏览器、报告、诊断与反馈的发布包自检通过，正常场景PASS，故意失败场景保留FAIL并阻止自动重试。

具体场景及客户端验收步骤见[测试方案](structured-test-design.md)。静态字段和映射检查不能证明自然语言预期、定位器或数据在业务语义上正确，仍需实际审阅与业务环境验收。

## 发布和工作区

ZIP：`.artifacts/releases/agent-auto-test-1792577129524.zip`。

SHA256：`15F4660B4407E183F53E0F3E957E7CA9A55E8A2030C580CDDE3798EE13987CDC`。

ZIP清单94个文件校验通过，不含本地.env、.auth或运行证据。

已升级工作区：`D:/Project/agent-auto-test-trial-20261020-navigation/agent-auto-test-1792476075135`。

升级备份在该目录`.test-workbench/design-upgrade-1792577267147/`；校验确认.env、工作台、项目主配置与登录态保持不变。

该工作区doctor、agent:smoke与agent:failure-smoke通过，日志位于`.test-workbench/design-doctor.json`、`design-smoke.log`、`design-failure-smoke.log`。

未验证DeepSeek客户端自主生成质量、真实系统及媒体业务操作；没有重放历史业务写操作。新任务先完成结构化设计再绑定，旧Run和配置保持原样。
