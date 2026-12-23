# 在 DeepSeek Harness 中测试

本次新增导航门禁请先阅读 `docs/navigation-reliability.md`，运行 `npm run doctor` 核对发布版本，再运行 `npm run agent:navigation-smoke`。真实 UI 绑定提供已观察导航及独立页面标志，按导航→页面就绪→业务动作执行；前置失败时保留证据并报告业务未验证。

将解压目录设为工作区，发送：

```text
阅读当前目录 README.md 和 DEEPSEEK-QUICKSTART.md。
运行 node distribution/doctor.cjs；缺少依赖则运行 setup.cmd。
然后运行 node distribution/demo.cjs --dry-run。
通过后运行 node distribution/demo.cjs。
检查退出码、Run、截图和报告，告诉我实际结果及证据路径。
本轮只运行本地示例。
```

接入流程自检可运行`npm run agent:smoke`及`npm run agent:failure-smoke`，分别检查真实本地Chromium通过和故意失败后的诊断/禁止重复执行；不访问真实业务。自检不代表模型已理解任意需求。

实际测试需求时，给DeepSeek Harness发送：

```text
阅读AGENTS.md、skills/agent-workflow/SKILL.md和docs/agent-workflow.md。
本次需求链接：<链接>；本次授权范围：<业务线、页面及允许操作>。
使用npm run agent -- init创建独立工作流，然后根据next的status、instruction和commands继续。
按docs/knowledge.md检索并阅读对应业务技能及场景模板，核对适用范围和证据；不要沿用历史实例。
实际阅读正文和原型，整理规则并设计用例。按docs/generation-review.md主动独立复核，补漏后复查修改及受影响场景。
仅生成用例时初始化加 --cases-only，交付完整清单与简短摘要，不执行。执行任务先观察目标页面，再绑定定位器、样本和断言。
已明确规则自行审阅；已有账号配置先检查，实际缺少什么再具体询问。
每步登记真实产物，预检通过后只执行授权范围。失败先保留证据并诊断，不改预期、不自动重复创建。
最后给出实际执行范围、结果、失败原因、证据和剩余缺口。
```

客户端验收需要由DeepSeek Harness中的真实Agent运行上述流程。本包CLI自检与客户端智能决策验收分开报告；如果客户端不能执行命令或查看图片，明确缺少的能力和影响范围。

客户端需要允许本地命令和工作区文件访问。如果客户端不能调用 CMD，可在工作区终端运行 npm ci --omit=dev 和 npx playwright install chromium，再执行上述 Node 命令。

演示通过后，再配置自己的系统地址、账号、页面定位器和预期数据。可用 CLI：cases、tasks、runs、execute、requirements、generate-cases、allure-report。不要将 dry-run 当作真实测试通过，也不要将执行 PASS 当作完整需求覆盖。

读取钉钉或 TAPD 需求时，阅读 `skills/requirement-document/SKILL.md`，运行 `npm run requirements -- fetch --url "<链接>" --title "<需求短名>"`。钉钉适配已随包提供；需要安装并登录 DWS。可先运行 `npm run requirements:smoke` 验证离线链路，无需另一个项目。报告投递见 `docs/runtime/dingtalk-cli.md`。

读取后检查 `review_items`、`assets` 和 `analysis_readiness`，实际查看已下载原型图、审阅表格和附件，再提取规则。READY_FOR_CODEX仅代表正文取得，不能将未读图片或待确认范围计入完整验收。
