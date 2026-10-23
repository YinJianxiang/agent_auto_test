# 需求规则与业务验证

生成器、用例校验、执行器、Run 汇总、Markdown 和 Allure 使用同一套规则契约。适用于各项目，不包含投放、素材或报表的固定业务规则。业务知识库保持原配置，Market 默认仍不读取知识库。

## 生成与审核

需求分析保存全部非空原文行及行号，不再只取前12条验收候选。关键词用于列候选测试范围；没有命中关键词的正文仍在 `requirement_inventory.lines` 中等待审核。图片和外链单独列为 `not-reviewed`，获取文件成功不会自动变成内容已审核。

AI 负责阅读正文和图片、提取规则、核对预期与出处、填写前置条件和输入，并记录审核理由。规则中的业务含义确实缺失或存在冲突时才需要业务确认。工具验证版本、引用和执行证据；工具不会仅凭“原文存在这句话”判断语义正确。

规则清单示例（所有 `file` 相对仓库根目录；`metadata.rule_catalog` 本身相对输入用例文件）：

```json
{
  "complete": false,
  "scope": "已核对的查询规则；其他规则尚待审核",
  "documents": [{"file": "docs/requirements/example/requirement.md"}],
  "rules": [{
    "id": "R-001",
    "module": "查询",
    "expected": "筛选后仅返回样本a，金额为2",
    "preconditions": ["已准备样本a和干扰样本b"],
    "inputs": ["选择a"],
    "evidence_refs": [{
      "file": "docs/requirements/example/requirement.md",
      "line": 3,
      "quote": "筛选后仅返回样本a，金额为2"
    }],
    "review": {"status": "confirmed", "reviewer": "AI", "reason": "核对原文和数据准备方式，未追加其他业务条件"}
  }]
}
```

`preconditions: []`、`inputs: []` 表示已核对且无额外条件；省略表示尚未核对。`assumption`、`uncertainties`、`blocked_reason` 会保留为待确认项，不允许凭 `confirmed` 标签直接消除。引用必须包含真实文件、行号和可匹配的引文；规则清单、正文、关联文档和原型证据会固定 SHA256。任一文件变化，业务验证需重新生成、审核及绑定。

`complete: true` 只是申请完整性核对。只有声明了 `documents`，所有非空原文行都被规则引用或显式标记为已审核上下文，且图片/外链已审核、所有规则已确认，才能得到 `inventory_complete: true`。上下文格式为 `context: [{line: 1, end_line: 2, reviewer: "AI", reason: "标题和背景，无额外验收规则"}]`。图片/链接记录放在文档的 `links` 中：`{url, status: "reviewed", file: "本地证据路径", reviewer, reason}`。图片的业务解释仍需要审核，不由文件哈希推导。

生成保留每条规则的前置条件、输入、原文预期及待补项；合并场景不会丢弃各规则前置条件。模块测试先于主流程，主流程不能替模块规则补覆盖。规则清单模式拒绝夹带旧 authored cases。旧知识计划器仅生成已观察页面的冒烟检查；筛选边界、日期默认值、导出格式、计算和角色矩阵改为待确认问题，不再自动补成验收结论。原子计划也明确标为待确认测试方向。

## 绑定与执行准入

每例的 `metadata.verification.level` 取值：

| 值 | 用途 | 执行PASS能否计入业务规则验证 |
|---|---|---|
| `business` | 已确认规则与独立断言 | 必须再核对本次证据 |
| `smoke` | 入口、控件等冒烟检查 | 不能 |
| `observation` | 探测或待确认行为 | 不能 |

规则清单生成的用例默认是未绑定的 `business` 草稿，绑定结构如下：

```json
{
  "rule_ids": ["R-001"],
  "verification": {
    "level": "business",
    "bindings": [{
      "rule_id": "R-001",
      "kind": "positive",
      "assertion_indices": [5],
      "oracle": {
        "kind": "requirement",
        "description": "用已确认的固定样本ID和金额核对，不从查询响应回填预期",
        "rule_ids": ["R-001"]
      },
      "review": {"reviewer": "AI", "reason": "动作5核对目标记录及金额，对应R-001"}
    }],
    "limitations": []
  }
}
```

动作索引从0开始。`assertion_indices` 必须指向受支持的断言，不能绑定点击、导航、截图或流程复用中的入口断言。每条规则都需绑定；明确的部分验证可设置 `allow_partial: true`，同时列出 `limitations`，未绑定规则不计入实际验证。

| `kind` | 额外检查 |
|---|---|
| `presentation` | 按确认规则检查可见性、文本或结构 |
| `positive` | 必须有非空的精确记录断言，核对已知主键和预期字段 |
| `boundary` | 除命中记录，还要先核对边界内外样本都存在，再核对排除项为0 |
| `empty` | 允许合法空态，必须绑定空态或零数量断言 |
| `calculation` | 非空记录及计算值；独立公式、字段映射、精度、空值口径 |
| `export` | 非空文件记录及值；引用此前本次下载，拒绝被其他结果覆盖的文件引用 |

边界绑定填写 `sample_indices`、`included_keys`、`excluded_keys`。样本断言必须在业务断言前，使用精确记录断言核实两侧样本；复合主键用 `|` 连接。计算预期的 `oracle.kind` 为 `formula`，并填写 `formula`、`field_mapping`、`precision`、`null_policy`。

独立预期可以来自已确认需求、配方或独立公式。业务断言禁止用 `${RESULT:...}` 或 `${ENV:...}` 直接回填实际值。动态造数ID使用 `${FIXTURE:fixtures.name.rows.0.id}`：执行器从本次配方的独立快照取值，后续响应的同名 `saveAs` 不会覆盖它。仅做UI/API一致性检查时可使用 observation，且不会计为独立业务验收。

整批用例先校验，再准备数据、打开浏览器和执行写操作。未确认规则、缺断言、空正向预期或失效版本都会列出具体原因。原有任务授权、场景前提、数据准备及清理检查继续生效。

## 执行证据与覆盖

每个成功动作都记录 `execution_status`、`action_revision`；Attempt记录 `case_revision`。实际验证必须同时满足：本次 live Attempt 已结束并PASS、规则及用例版本有效、绑定断言实际完成且版本一致、Run已结束且数据已清理。旧PASS、dry-run、mock、缺断言记录、未结束尝试或清理失败均不能获得业务验证通过。

标准Run增加 `summary.business_verification`；标准报告旁输出 `verification.json`。报告分别统计执行结果与业务验证结果，并列出“计划映射/实际验证”。覆盖分母是已声明规则清单；清单不完整时，即使清单内100%验证，也不能宣称整个需求覆盖。一个规则关联多个用例时必须全部有对应证据；仅执行子集不能把剩余用例算作已验证。

Allure自动读取同一判定。业务部分通过按 `PARTIAL_VERIFICATION` 单独展示；手填 `passed` 不能把缺规则或缺证据的用例提升为业务通过。历史用例保留原执行结果，未接入新契约的记录显示业务覆盖未评估。

```powershell
npm run cases -- audit cases/generated/example.json --output .test-workbench/reports/example-audit.json
npm run cases -- audit cases/bound/example.json --run .test-workbench/runs/RUN-ID/run.yaml --output .test-workbench/reports/example-verification.json
```

`audit` 只读审核，不执行用例、不改原文或预期。缺版本/绑定时返回非零；业务覆盖和逐例问题写入输出。规则或绑定的语义仍由审核者根据需求确认，这套机制用于防止遗漏、无依据结论与执行证据缺失被静默当作通过。

## API与数据库记录断言

`api-request`、`db-query` 可直接作为业务断言，需配置 `expect.records`，不能仅以HTTP200或SQL执行成功代替记录校验。例如：

```json
{
  "action": "api-request",
  "url": "http://test.example/records",
  "expect": {
    "status": 200,
    "records": {"path": "data.items", "keyColumns": ["id"], "rows": [{"id": "a", "amount": 2}]}
  }
}
```

`path` 是JSON中的数组路径，省略时表示响应根数组。数据库同样使用 `expect.records`，从查询结果 `rows` 核对，不需要 `path`。按主键精确匹配记录数量及指定值，缺字段、重复主键、错误记录、错误数值和空正向结果均失败，并保存结构化差异。合法空态使用 `rows: []` 并绑定 `kind: "empty"`。这套核对不依赖页面或业务项目名称。
