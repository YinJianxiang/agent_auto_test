# Agent操作流程

本项目提供工具，外部Agent负责决策。`npm run agent -- next`根据真实产物给出下一步，避免客户端自行猜命令或跳过规则、绑定、预检与诊断。操作流程不自带模型客户端。

页面字段绑定、五分钟状态等待、上传及业务记录归属清理见[页面与数据执行说明](page-data-reliability.md)。新能力需要显式绑定；不能默认旧用例已经接入，也不能将工具自检结果视为业务验收。

需要刷账户、上传素材等独立工具时，先按知识选择工具，再使用[统一工具执行入口](runtime/tool-execution.md)关联任务、用例和步骤。读取返回回执并核验业务产物后，才能登记资源或执行结果；独立工具成功不自动推进阶段或将用例置为通过。

## 入口与阶段

knowledge和generate阶段按[业务知识阅读和覆盖复核](generation-review.md)执行，分别记录业务知识阅读与经验检索；生成前整理动态清单，初稿后对照原文复核。生成器的关联缺口提示不阻止保存草稿，也不证明业务覆盖完整。

用例生成后若正式设计尚未补齐，next返回design阶段；按[结构化测试方案](structured-test-design.md)补全并重新登记cases。设计通过后才能绑定动作、独立断言与步骤映射，不能将规则确认等同于可执行用例。

新流程为v4：evidence → knowledge → scope → rules → cases → bound → preparation → task → run → diagnosis → feedback → closeout。准备核验、分项诊断与收尾门禁见[工作流完成条件](runtime/workflow-completion.md)。scope登记[业务阶段覆盖](business-coverage.md)，cases关联实际设计步骤。knowledge和feedback强制经验检索审阅及回流，见[经验闭环](experience-workflow.md)。旧工作流不改写历史。

仅生成或优化用例时，`init` 加 `--cases-only`。完成[生成后复核](generation-review.md#生成后对照原文复核)后交付完整清单和摘要，不进入绑定和执行。

本地源码已配置时，init增加`--with-code`，在knowledge与scope之间启用code阶段，详见[本地代码辅助测试](runtime/code-assisted-testing.md)。工作流冻结本地配置及代码证据，后续检查来源变化；代码帮助定位与设计，不替代需求预期和运行结果。旧工作流没有code阶段，不自动改写。

```powershell
npm run agent -- init --url "<TAPD或钉钉链接>" --title "<需求短名>" --goal "<已授权范围>"
npm run agent -- next --workflow <init返回的workflow路径>
npm run agent -- record --workflow <init返回的workflow路径> --stage evidence --file <读取产物.json>
```

工作流文件和产物路径必须在项目内。只提供本地证据时可省略url，直接登记已有获取产物。每次Agent决策依据next的stage、instruction与commands；commands包含cwd和argv数组，不是待eval的shell命令。

|登记阶段|实际产物|Agent应完成的工作|
|---|---|---|
|evidence|requirements fetch输出JSON|检查正文是否取得、查看原型、保留未读范围|
|scope|business-scope.json|明确业务类型、必需阶段与知识来源，排除项精确对应用户指导|
|rules|rules-init后由Agent填写的规则清单|明确范围、条件、输入、预期及出处；仅实际歧义请求业务确认|
|cases|标准规则生成器产物|主动独立复核、补漏并复查受影响场景，保留待确认方向和简短摘要|
|bound|cases bind输出|观察正确页面，准备独立样本，审核动作、作用域和断言|
|preparation|绑定版本对应的准备核验JSON|核对会话、数据、控件及初态的真实证据和有效期|
|task|tasks create返回的已登记task.yaml|账号、环境、选择范围和授权能力真实可用|
|run|runs create返回的run.yaml|保持同一任务及用例版本|
|diagnosis|Agent编写的诊断JSON|依据本Run证据解释实际结果及限制|
|closeout|closeout命令生成的收尾JSON|核对清单、清理/保留状态、报告及摘要和附件回执|

未取得正文返回BLOCKED；没有已确认规则返回NEEDS_RULE_REVIEW。存在已确认规则时可以继续生成并只选择相应已绑定用例，其余缺口不会被自动确认。普通分析阶段返回ANALYST_ACTION_REQUIRED，表示由Agent继续工作，不代表必须询问用户。

登记前序阶段的新版本会让下游引用失效；历史引用及登记快照保存在工作流目录，既有Run及业务数据不删除。相同产物重复登记不会触发执行。Run进行中或待核对时拒绝刷新上游证据。

## 执行和失败处理

```powershell
npm run agent -- preflight --workflow <workflow.json>
npm run agent -- execute --workflow <workflow.json>
```

preflight调用现有执行器的dry-run，逐项检查results.executable、规则追溯阻塞及版本，保存预检记录。底层命令退出0但有不可执行用例时仍返回PREFLIGHT_FAILED。用例、任务、环境配置或预检证据变化后必须重新检查。

execute只在EXECUTION_READY执行现有执行器并生成原有报告。调用前记录分发标记；异常退出、运行中、未完成副作用和需核对的现场均不会被自动重试。执行失败返回非零退出码并进入诊断，预期保持不变。流程锁用于避免本入口并发重复执行；残留锁需人工检查进程及Run后处理，不自动删除锁来重试。

需要登录/账号时，使用已配置的账号别名和安全配置；确实缺失时问具体系统和用途。需要造数时先列所需样本、唯一标记和清理范围，沿用现有任务授权与fixture生命周期。只读观察不等于授权新增广告、删媒体项目或改业务预期。

默认按黑盒流程：准备数据、用户流程配置规则、触发、核对最终记录中的目标对象。业务数据按[准备要求](runtime/business-like-test-data.md)声明`kind: business-test-data`，核对母本、账号、身份、业务ID及隔离范围。自动fixture保留`business-like`数据质量检查；读库映射、队列及内部命中集合仅在专项测试或失败诊断时按需检查，不作为默认前置。

定位器失败时先检查当前URL/页签/登录态，再保存DOM与截图；确认控件语义一致后才修复。实际业务断言失败先比较独立预期、样本、时间和返回对象，再区分产品缺陷、数据变化或脚本问题。自动规则不凭错误字符串断言根因。

## 诊断格式

```json
{
  "run_id": "<本Run ID>",
  "run_revision": "<run.yaml当前SHA256，不含sha256:前缀>",
  "reviewer": "<实际Agent或审阅者>",
  "findings": [{
    "case_id": "<所选用例ID>",
    "test_goal": "本用例测什么",
    "expected": "独立业务预期",
    "actual": "实际观察到的结果",
    "failed_step": null,
    "reason": "已证实原因；不确定部分明确写推断/待查",
    "evidence": [{"file": "<本run.yaml>", "sha256": "<当前文件哈希>"}]
  }],
  "limitations": ["未取得或未验证的范围"]
}
```

每个所选用例都需诊断，证据必须存在且哈希匹配，至少引用当前Run；可额外引用截图、报告或数据对照。v4登记diagnosis后还需feedback及closeout，报告回执未核验不能返回COMPLETE；旧版本依原阶段完成。execution_outcome仍可能FAIL，requirement_inventory_complete也可能false，不能混淆完成与通过。建议回归场景由Agent审阅后进入新规则/用例版本，不直接自动执行。

## 客户端验收边界

回归完成后按[当前总报告](runtime/current-report.md)核对固定入口。正式 Run 报告出口自动合并已完成结果；跨任务需求先登记完整清单和任务绑定。规则变更后的历史复核单独留痕，不能作为本轮实际执行；交付须同时说明剩余失败、待重测和未验证项。

真实执行、分批执行和回归交付前，按[执行收尾与投递验收](runtime/dingtalk-cli.md#执行收尾与投递验收)核对报告覆盖范围、钉钉摘要及附件回执，并保存本地收尾记录。工作流 `COMPLETE` 与报告 `delivered` 分别验收；通知未完整送达时，最终答复明确投递状态及原因。

UI 正式绑定按[导航可靠性与回归测试方案](navigation-reliability.md)提供已观察导航与独立页面标志。运行时前置失败应报告业务未验证，并读取自动生成的失败 URL、净化 DOM 与截图。发布包可用 `npm run agent:navigation-smoke` 验证重定向、慢加载及错误页面阻断；它仍属于本地合成回归。

`npm run agent:smoke`验证本地合成需求→规则→用例→绑定→任务→实际Chromium执行→报告→诊断；`npm run agent:failure-smoke`验证保留失败及阻止重复执行。它们使用固定本地夹具，不验证模型是否理解任意需求。

DeepSeek Harness还需允许本地命令和工作区文件访问，并能阅读AGENTS.md/技能。尚未在其UI中真实跑过完整自主决策流程时，报告应明确“CLI链路已验证，客户端智能决策待验收”，不能把自检通过当作DeepSeek客户端验收通过。


## 自主规划与证据依赖

v4 的 `next` 保留原有字段，新增 `planning`：`recommended_stage` 是建议，`missing_evidence` 列出缺失证据及依赖，`recordable_stages` 表示依赖已登记、可尝试登记或重新审阅的阶段；登记时仍校验实际内容。

Agent 可调整调查顺序并复用有效证据。业务范围可先于知识与代码审阅登记；任务可在绑定后登记，Run 仍需任务及准备核验。执行仍要求全部证据及当前预检通过。

证据修改仅使直接和间接依赖失效并保留历史；知识更新保留独立业务范围，准备核验更新保留任务定义并使 Run 及收尾失效。运行中及待核对现场仍禁止修改。旧版保持原顺序。仅用例模式不提供跳过评审或直接执行的通道。
