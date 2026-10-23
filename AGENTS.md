# 项目能力入口

测试任务先用`npm run code-assist -- status`检查本地源码配置；已配置时新建工作流加`--with-code`，按`docs/runtime/code-assisted-testing.md`收集并审阅代码辅助证据。代码路径配置和源码证据保存在本地`.test-workbench/`，知识库只保留脱敏可复用方法。

准备测试数据时按`docs/experience-workflow.md`的“测试数据边界”执行：实例数据保存到本地任务目录，不进入知识库或经验库。

收到用户纠正、明确业务口径或可复用测试指导时，按`docs/experience-workflow.md`将脱敏原话及适用范围捕获为经验候选。新测试流程强制登记经验检索审阅、用例采用关系和执行后反馈。

接到“测试需求、继续执行、分析测试失败”等任务时，先读`skills/agent-workflow/SKILL.md`，通过`npm run agent -- init/next`取得阶段指引。按真实证据登记推进，不从关键词或页面存在控件推定已确认规则。仅获取文档时使用下面的需求读取入口。

需要读取 TAPD 或钉钉文档时，阅读本项目 `skills/requirement-document/SKILL.md`，使用 `npm run requirements -- fetch`。本项目已包含读取器及MCP客户端，使用当前项目`.env`，无需调用其他项目的读取脚本。

读取后检查 `analysis_readiness`、`review_items`、来源片段和资产清单，实际查看原型图及解析附件，再整理需求规则。正文读取成功不代表图文已审阅或用例已确认。

从需求生成正式用例时按`docs/requirement-understanding.md`建立结构化规则清单，使用rules-init/rules-check及cases bind。范围、预期或确认未完成的项只生成无动作测试方向；明确规则由Agent审阅，实际歧义才请求业务确认。

打包入口为 `scripts/distribution/package.ps1`；发布包包含读取技能、配置示例和文档自检，不包含凭证或运行证据。测试执行框架与需求读取层保持分离。
