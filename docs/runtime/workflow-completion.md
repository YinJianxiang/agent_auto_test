# 工作流 v4：准备、诊断与交付门禁

新建工作流：evidence → knowledge →（code）→ scope → rules → cases → bound → **preparation** → task → run → diagnosis → feedback → **closeout**。旧v1/v2/v3保留原阶段，不改写历史；需要新门禁时新建工作流并登记真实证据。

## 准备核验

绑定后，`next`给出`preparation`输出路径、绑定文件SHA256及用例ID。Agent先在已有授权内补齐能自行准备的会话、合法规则和业务样本，再登记核验。缺健康最终记录时保留阻塞，不直接写最终任务/动作记录表。

文件包含`bound_revision`（不加sha256前缀）、`reviewer`、`reason`、`cases`。每条`case_id`对应已绑定用例，`checks`恰含四个唯一ID：`session`（环境、身份和会话）、`data`（有效母本、正反例、独立预期及回读）、`controls`（真实页面控件与操作一致）、`initial-state`（筛选初态或获准业务目标的初态）。

每项填写`status: ready|not-applicable`及具体`reason`。ready项还需`checked_at`、`valid_until`（ISO时间）、`evidence: [{file,sha256}]`。真实网页操作的会话、控件、初态及业务测试数据的数据核验不能写不适用。过期或绑定版本不一致会阻止执行；执行结束后保留当时核验，不因原有效期过去阻止收尾。

用`agent record --stage preparation`登记后才允许登记task。更新准备记录使下游失效并保留历史；已运行或结果不明时先核对现场。清理范围仍按资源设计、fixture清单和用户指导；样本、规则、管控记录分别处理，不用“清库”扩大删除。保留样本采用现有preserved生命周期。

## 分项验收与诊断

真实媒体验收资源（`data_quality.validation_layer: media`）必须在`test_design.result_components`声明独立媒体动作分项，`role: media-action`、`requires_refresh: true`。选择命中、记录字段和媒体动作按需求分开定义，防止一个空字段覆盖其他分项结果。其他场景也可声明分项。

```json
{"result_components":[{"id":"media-result","role":"media-action","expected":"获准目标在约定窗口内由业务动作关闭","step_ids":["VERIFY_MEDIA"],"requires_refresh":true,"automatic":true,"window_seconds":60}]}
```

窗口来自本次需求或用户约定，示例60秒不是通用默认值；step_ids必须指向真实设计步骤。声明随设计冻结，绑定后修改需重新审阅和预检。

诊断finding的`components`按相同ID逐项填写`status: PASS|FAIL|BLOCKED|NOT_VERIFIED`、`reason`、`evidence`。PASS还需当前用例版本中实际执行通过的步骤；要求刷新时填`refreshed: true`，要求自动动作时填`manual: false`，限时项填`triggered_at`和`observed_at`。人工恢复、未刷新、负时间差、超时证据不能标为限时自动通过；迟到结果单列，不回改窗口结论。

未通过的用例还需`failure_layer: preparation|binding|selection|action|observation|cleanup|unknown`和`cause_status: confirmed|inferred|unknown`。动作层授权错误或成功须读真实动作证据；网页登录正常不证明媒体授权有效。账号恢复工具和最多一次限流重试按业务知识执行，框架不根据关键词自动写业务。

## 收尾及通知

v4执行结束先持久化结果，通知状态为`deferred`，不发送缺少诊断的中间报告。登记诊断与反馈后，`closeout`将经版本校验的逐用例诊断及分项结果加入正式报告，再核验投递。直接执行器及旧工作流仍保留原有执行结束通知行为。

诊断与feedback完成后返回`CLOSEOUT_REQUIRED`，执行：

```powershell
npm run agent -- closeout --workflow <workflow.json>
```

该命令只生成/投递已有Run报告并登记收尾，不造数、不重跑用例。它核对当前完整清单、Run版本、样本与业务资源清理/保留状态、报告内容和回执。摘要和附件分别需要消息ID、会话ID；群聊回执必须匹配目标群。同内容已送达回执复用，未知状态沿已有任务查询，不自动重发。

发送失败、未知或部分送达返回`DELIVERY_PENDING`，保留测试结论，不能转成业务重测。未配置收件人时记录`not-configured`及原因，最终答复明确未投递。用户明确要求跳过时可手动登记closeout，delivery为`skipped-by-user`并引用用户指令文件（speaker为user、operation为skip-report-delivery、text保留原意）；接口错误或未配置不能冒充用户跳过。

收尾包含`run_id`、`run_revision`、`reviewer`、`report: {file,sha256}`、`inventory: {case_ids,evidence}`、`cleanup: {status,resource_status,evidence}`、`delivery`。也可用`agent record --stage closeout`登记真实证据。清单必须与当前绑定文件全部用例一致；跨任务汇总仍按[current-report](current-report.md)显式配置全量清单和替换关系，不自动推断重复。

初始化冻结项目.env中的投递对象；临时清空进程收件变量或更换对象会阻止预检/收尾。执行器返回持久化到Run的`last-delivery.json`，Agent执行返回另存工作流下`execution-result-<Run ID>.json`。最终COMPLETE返回`delivery_status`；报告送达不改变业务失败结论。

门禁检查结构、版本、证据哈希及可检验时序，不能自动证明截图内容、业务口径或用户原话语义。Agent仍须实际审阅，独立脚本观察不能冒充正式工作流通过。
