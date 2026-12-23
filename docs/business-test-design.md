# 专项测试设计与资源依赖

新正式用例使用test_design.version=2。在原有步骤、规则和绑定基础上增加strategy、resources、resource_review；每步增加resource_ids。现有v1保留兼容，不宣称通过新检查。方法与资源均由Agent依据真实需求填写，不按标题关键词自动确认。

## 1. 选择专项方法

根据实际用户行为、状态变化和跨页面影响选择类型，strategy.reason说明需求依据。混合需求选择两个或三个components，并在步骤中验证跨模块结果。每条用例只声明自身覆盖范围，其余检查项填写不适用理由；整个需求的覆盖仍由规则清单和场景矩阵审阅，不以所有检查项填满证明完整覆盖。

| type | 必须审阅的检查项（完整id为type/下列名称） |
|---|---|
| dashboard | metric-oracle：指标公式/独立预期；filter-boundaries：筛选/边界；dimension-consistency：汇总/维度一致性；presentation-export：展示/导出 |
| workflow | state-transitions：合法/禁止迁移；permission-gates：角色/放行；retry-concurrency：重试/幂等/并发；cross-page-effects：跨页/异步/恢复 |
| batch-create | resource-chain：资源链；parameter-combinations：边界/互斥/组合；step-propagation：返回修改/清空传播；creation-reconciliation：数量/配置/部分失败/清理 |

```json
{"strategy":{"type":"dashboard","reason":"本用例验证需求明确的列表标题，范围不涉及数据操作","components":["dashboard"],"checks":[
  {"id":"dashboard/metric-oracle","status":"not-applicable","reason":"本用例不涉及指标","step_ids":[]},
  {"id":"dashboard/filter-boundaries","status":"not-applicable","reason":"本用例不涉及筛选","step_ids":[]},
  {"id":"dashboard/dimension-consistency","status":"not-applicable","reason":"本用例不涉及数据维度","step_ids":[]},
  {"id":"dashboard/presentation-export","status":"covered","reason":"核对需求中的标题字面值","step_ids":["HEADING"]}
]}}
```

covered必须关联存在的step_id；not-applicable必须说明理由且step_ids为空。检查项遗漏、重复、未知或尚未确定均不能通过设计校验。通用方法中的例子不能直接变成当前业务预期，范围、默认值和公式应引用已确认规则。

## 2. 建立资源依赖

默认采用黑盒方案：准备数据、用户流程配置规则、触发、核对最终记录中的目标对象。中间读库、队列和命中算法只在用户明确要求或失败后诊断时检查，不自动扩为强制步骤。业务数据按[造数质量约束](runtime/business-like-test-data.md)声明`kind: business-test-data`，核对母本、账号、身份、业务ID及隔离范围。

把每个前置资源按准备顺序写入resources。depends_on只能引用前面已声明的资源，因此循环、自依赖、未知依赖和逆序会被拒绝。每个依赖必须有relationship，关联到一个实际核验条件。每步resource_ids声明使用的资源；不需要资源时填空数组并说明resource_review.reason。

资源字段示例（示例值不是业务事实）：

```json
{
  "id":"account","description":"本次测试需要关联策略的授权账户",
  "depends_on":["strategy"],"preparation":"读取授权测试账户并检查其策略关联",
  "relationships":[{"resource_id":"strategy","condition_id":"linked","description":"账户关联本任务策略"}],
  "conditions":[{"id":"linked","description":"账户关联策略ID与本任务策略ID一致","expected":true}],
  "status":"ready","cleanup":{"mode":"not-required","reason":"本步骤仅只读核验既有账户"},
  "verification":{"file":"<本轮准备证据目录>/account-check.json","sha256":"实际文件SHA256"}
}
```

资源需要清理时cleanup.mode填required，并填写procedure和reason。该字段记录责任和方案，不会自动执行自由文本SQL或清理命令；实际准备和清理继续使用任务授权及已有资源/fixture机制。

## 3. 登记真实核验记录

先通过授权的只读查询、API或页面观察获取证据，保存到[本轮准备证据目录](runtime/output-layout.md)，再生成核验记录。示例中的占位符替换为实际项目相对路径。凭证使用现有本地认证存储；实例数据、核验记录、接口结果及截图不上传知识库。

```json
{
  "operation":"test_resource_verification","resource_id":"account","status":"ready",
  "definition_revision":"sha256:资源定义哈希",
  "dependency_revisions":{"strategy":"sha256:上游资源定义哈希"},
  "environment_ref":"当前任务环境","reviewer":"实际审阅者",
  "checked_at":"实际核验时间ISO格式","valid_until":"依据资源易变性确定的到期时间ISO格式",
  "source_evidence":[{"file":"<本轮准备证据目录>/account-observation.json","sha256":"实际文件SHA256"}],
  "checks":[{"condition_id":"linked","expected":true,"actual":true,"passed":true}]
}
```

用tools/design-resources.js的definition(resource)计算定义哈希（不含verification字段），用tools/common.js的sha256File计算文件哈希。先固定资源定义，再记录核验，最后填写verification，避免循环哈希。依赖资源的定义哈希也必须固定。

绑定、执行预检及执行前检查文件哈希、资源定义、上游定义、环境、时间、全部条件和来源文件。缺失、过期、篡改、跨环境或条件不满足会阻断；执行过程进入资源阶段后发生的失败记录为resources，业务未验证。通过记录校验不等于实时重新查询业务系统：易变资源应在执行前重新观察并生成新用例版本。证据语义真实性仍需Agent审阅，不能手填true代替观察。

## 验收

运行node --test test/design-methods-resources.test.js，覆盖专项缺项/混合方法、依赖逆序/循环、关联缺失、错误环境、过期和变更证据。再运行npm test及发布包agent:smoke、agent:failure-smoke。真实业务验收选择一条看板需求和一条批创需求：审阅专项覆盖，故意将资源标记missing或设置过期证据，确认依赖操作不会执行；随后重新获取证据，按任务授权执行。测试数据始终保存在任务目录。
