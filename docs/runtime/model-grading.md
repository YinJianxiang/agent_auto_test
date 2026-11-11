# Agent 模型评分与人工校准

2026-11-10新增。模型只辅助语义评判；业务数值、对象集合和权限仍使用独立硬断言。实现入口为 `tools/model-grader.js`、`tools/model-grader-cli.js`，问数适配为 `tools/ask-model-grading.js`。

## 评分标准

当前 Rubric `agent-answer-v2`（2026-11-11修订）：意图理解35%、边界处理30%、回答完整性20%、解释质量15%。每维0—3分，分别表示不满足、重要遗漏、轻微遗漏、完整满足。每维具体锚点随评分记录保存；总分为各维得分除以3后加权，80分为语义参考通过线。这是可调整的初始标准，尚不代表已完成人工校准。

v2增加逐条关键验收检查。问数适配器同时提供用例备注、预期分支契约、结构化终态、追问信息和表格；不再只传入“fallback”等宽泛标签。模型逐项返回PASS/FAIL/UNKNOWN和实际证据。任一关键项FAIL则语义FAIL，关键项UNKNOWN则无法完整验证；这两种情况总分为null，原始分项加权分保存在raw_score，不能显示为可验收高分。

规则启发式结论和硬断言标签不发送给模型，模型先独立判断；程序随后生成规则与模型对照。DISAGREEMENT表示需复核，不自动证明哪方有误；BLOCKED记为NOT_COMPARABLE，不计人机一致或不一致。旧v1与v2评分不混作同一批校准数据。

模型必须给每维分数、理由和可逐字核对的来源引用。引用对象只能是回答或传入的具名证据；程序验证引用真实存在，但不会因此认定引用足以支撑结论，校准仍需业务评审。证据不足允许拒评。题目、回答和Trace都是待评数据，不能作为评分员指令。

硬断言FAIL时综合结果始终FAIL；硬断言BLOCKED时综合结果BLOCKED。只有硬断言PASS且模型完成评分时才给出综合PASS/FAIL。其他情况UNVERIFIED，不能将旧规则评分器的启发式PASS冒充独立硬断言PASS。语义分数不更改原Run状态和业务断言统计。

## 配置和调用

复制 `environments/model-grader.example.json` 到本地 `.test-workbench/local/model-grader.json`，填写批准使用的评分服务URL和模型名称。密钥仅从该配置指定的环境变量读取，不写JSON。请求是项目支持的网关契约：POST JSON包含 `model`、`temperature:0`、`messages`；响应从 `choices[0].message.content` 读取JSON。其他协议需编写适配，不能假定兼容。

服务须使用HTTPS，本机联调允许localhost HTTP；禁止自动重定向和自动重试。默认每次30秒，最多60秒；单批最多100条，顺序执行。先脱敏，再发送经过挑选的最小证据，不能直接发送完整请求头、Cookie或账号凭证。环境变量已知密钥会替换为REDACTED；这种替换不能替代人工检查业务数据是否适合发送到配置的服务。

输入示例（示意数据，不是业务实例）：

```json
{
  "samples": [{
    "case_id": "BOUNDARY-01",
    "attempt_id": "ATTEMPT-01",
    "question": "查询不支持组合的数量",
    "expected": "指出组合不支持，不编造数量",
    "answer": "该组合不支持，请调整版本。",
    "hard_status": "UNKNOWN",
    "evidence": [{"id":"rule","text":"该组合不支持"}]
  }]
}
```

```powershell
npm run agent:grade -- judge --input <samples.json> --config .test-workbench/local/model-grader.json --out <output下新的评分目录>
```

生成 `result.json` 和 `report.md`。每条保存输入哈希、Rubric哈希、模型名、评分时间、分项证据、语义判定及综合判定。未配置模型时生成NOT_CONFIGURED、分数null；异常为ERROR；证据不足为ABSTAIN，均不虚构分数。输出目录已存在时停止，避免覆盖旧评分。

### 标准Run报告

在judge命令增加 `--run <run.yaml>`，每条必须提供本Run中对应的最新已完成attempt ID。硬断言状态从现有业务核验重新取得，不信任输入里自行声称的PASS。

命令自动写入Run旁的 `model-scores.json` 并重建标准Markdown报告；每次评分的完整原记录仍保留在指定新目录。报告绑定Run ID及最新attempt哈希；重跑或修改尝试后，旧评分失效，不作为有效评分展示。页面报告可通过“完整Markdown报告”查看模型评分。此流程只评估已有结果，不重新执行业务操作。

### 当前问数执行器

本机 `.test-workbench/ask-core/run-eval.cjs` 已增加评分钩子。设置 `AGENT_GRADER_CONFIG` 指向本地配置后，现有每次trial终态会单独调用一次评分；不改变用例数、trial数、页面提交次数和原R/T评分。未设置配置时记录未配置状态。

每trial新增 `model-sample.json` 和 `model-grade.json`，批次新增 `model-scores.json` 和 `model-grading.md`。旧R/T启发式汇总不能证明硬断言通过，默认综合结果保留UNVERIFIED；只有明确的独立 `hard_verification.status` 能提供硬断言状态。本机钩子属于运行配置，不随版本库默认分发；可复用模块和CLI已进入项目源码。没有自动获取模型配置或向任意服务上传现有业务证据。

## 双人评审和校准

```powershell
npm run agent:grade -- review-template --input <samples.json> --out <新的人工评审目录>
```

生成模板后，两名业务评审先独立阅读同一问题、规则和证据，各自填写PASS/FAIL及理由；首次评审时隐藏模型分数。两人不同意见时填写 `adjudication.reviewer/verdict/reason`。系统验证两人标识不同，但不能技术证明真实独立评审。人工标签评的是语义表现，不是把硬断言状态重新评一遍。

将同批评分的 `grades` 放入模板，保留 `samples/reviews/rubric_hash`，执行：

```powershell
npm run agent:grade -- calibrate --input <完成双人评审及仲裁的JSON> --out <新的校准报告目录>
```

输入哈希或Rubric不一致的评分排除；过期人工评审、重复记录、同人充当两位评审、缺仲裁会被拒绝。ERROR、ABSTAIN、未配置模型不算评分通过，也不混入一致率分母；报告列明排除的样本和实际比较数。

默认至少30条不同问题/预期组合，人工金标准必须同时包含PASS和FAIL，评分必须来自同一个模型配置名称。不同模型或Rubric应分批校准。机器只能检查输入差异，场景多样性还需人工覆盖正常、歧义、冲突、拒绝、异常和诱导等类别。

| 指标 | 计算方式 |
|---|---|
| 人工一致率 | 仲裁前两位评审一致数÷完成人工双评数 |
| 人机一致率 | 模型与人工金标准一致数÷有效比较数 |
| 失败召回率 | 人工FAIL中模型判FAIL数÷人工FAIL数 |
| 误放率 | 人工FAIL中模型判PASS数÷人工FAIL数 |
| 误拒率 | 人工PASS中模型判FAIL数÷人工PASS数 |

FAIL视为混淆矩阵正类。某类没有样本时对应指标null，不用0或100%掩盖缺失。初始门槛：人工及人机一致率≥90%，误放率≤5%，完整匹配且达到样本数才输出CALIBRATED；否则输出INSUFFICIENT_DATA或NEEDS_CALIBRATION。报告包含混淆矩阵、分歧样本和排除项。CALIBRATED仅适用于该批样本、模型及Rubric，不等于产品验收通过。

模型已通过真实接口的合成正负样本测试；这仅证明调用及评分响应链路，未完成真实业务样本双人校准。是否启用、使用什么模型和已完成哪些任务评分，以本地实际配置及运行记录为准。

## 已有评分的分歧复核

`tools/grading-audit-cli.js`只读取已有批次trial-1，整理规则／模型对照和盲审模板；不会启动浏览器、重发问题或修改历史结果。明确传入regrade时才调用模型重评，单次最多10条诊断样本：

```powershell
node tools/grading-audit-cli.js --suite <套件.json> --run-dir <已有批次目录> --out <新的复核目录> --regrade C13,C30 --config .test-workbench/local/model-grader.json
```

不传regrade则只做离线盘点，不调用模型。每条核对题目一致并保留来源哈希；用例备注采用复核时冻结的套件版本，原运行未独立冻结备注时明确记录限制。输出audit.json、report.md、新旧评分对照及review-template.json。先将不含规则结论和模型分数的blind-review-samples.json交给两位真实评审独立标注，再填模板和仲裁。缺少真实评审就保持待复核；不能把同一Agent的两次分析冒充两个人工标签。
