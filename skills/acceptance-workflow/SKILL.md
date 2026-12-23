---
name: acceptance-workflow
description: 用户要求匹配TAPD需求、先冒烟再全量、失败生成问题文档并由本人钉钉卡片确认提单或拒绝后结束时使用。
---

先读[两阶段流程](../../docs/runtime/acceptance-workflow.md)，使用 `npm run acceptance -- init --query "<名称/编号/链接>"`。

唯一定位需求，模糊候选让用户选择。准备阶段遵循 `skills/agent-workflow/SKILL.md` 的知识、规则、资源、绑定及预检要求；业务造数使用test-data技能。本入口不做影响范围分析或关键词用例生成。

审阅每条用例属于冒烟或回归，绑定同需求、同用例源的两个独立工作流。全量包含全部用例，不以冒烟历史结果冒充本轮全量执行。冒烟未全部通过时不进入全量。

对当前阶段所有非PASS用例按真实证据诊断，区分产品、环境、数据、自动化及待查。生成问题文档后request-confirmation先监听、再发送本人互动卡片；用户确认后才提交冻结的产品问题，拒绝不提单。两种选择都结束本轮，不自动重测。无人点击时保持等待。

卡片和事件操作按dingtalk-aicard、dingtalk-chat、dingtalk-event契约，不用本人文本消息监听代替卡片回调。缺配置时报告具体缺口，不复制原项目凭证或使用他人身份。原工作流的诊断与经验反馈仍需登记，全部产物按[产物目录](../../docs/runtime/output-layout.md)保存，沿用 init 返回的流程文件路径，不在 `output/` 根手建任务。
