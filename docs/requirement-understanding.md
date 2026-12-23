# 需求证据—业务规则—用例—绑定

语义理解由当前Agent或业务人员完成；程序验证来源、结构、规则版本、适用范围和确认记录。没有新增外部模型调用，关键词只用于列出候选分析方向。

## 使用流程

生成前与初稿生成后执行[业务知识阅读和覆盖复核](generation-review.md)，记录知识来源、动态覆盖清单、组合理由及遗漏处理；经验无匹配不能替代业务知识阅读。

生成前按[场景矩阵与用例分层](scenario-matrix.md)梳理适用组合、排除原因及页面/流程层级。通用结构由框架检查，具体维度由项目配置提供，业务预期从已审阅规则取得。配置及静态 planned 均不能替代真实执行证据。

1. `npm run requirements -- fetch --url "<链接>" --title "<需求短名>"`：读取正文、关联文档和资产，保留返回的快照路径。工作流目录取自本轮工作流，见[产物目录](runtime/output-layout.md)。
2. `npm run requirements -- rules-init --evidence "<快照路径>" --output "<本轮工作流目录>/rules.json"`：冻结来源Markdown、建立空规则清单及图文审阅事项。
3. 当前Agent阅读来源与原型，填写rules。梳理角色、前置条件、主/异常流程、业务规则、字段约束、状态、权限、数据依赖和跨系统流程。按需求选择适用项，不适用写原因；程序不会凭关键词推定这些语义。
4. `npm run requirements -- rules-check --file "<本轮工作流目录>/rules.json" --output "<本轮工作流目录>/review.json"`：检查每条规则和整体缺口。明确规则允许Agent审阅，只有不明确项需要业务确认。
5. 使用规则目录生成用例。已审阅规则生成待绑定用例；未确认范围或预期生成无动作的“待确认测试方向”。
6. 完成[结构化设计](structured-test-design.md)和[生成后复核](generation-review.md#生成后对照原文复核)。漏提或误提时先修订规则，增量补齐并复核后登记完整 cases。仅用例模式按 next 交付，不绑定。
7. `npm run cases -- bind --input <生成用例.json> --bindings <审核动作.json> --output <绑定用例.json>`：绑定前核对来源、规则、设计、范围及独立断言。成功返回BOUND_NOT_EXECUTED；测试仍需走原有TestTask/Run流程。

项目系统配置仍由原有`test-workbench.yaml`或`HARNESS_PROJECT_CONFIG`确定。生成时使用自定义`--project-config`，绑定时也需选择同一项目配置。

## 规则字段示例

以下是结构说明；将来源文件、哈希和审阅记录换成真实证据，不将占位值作为确认。

```json
{
  "id": "STATUS-ON",
  "module": "项目状态",
  "origin": "explicit",
  "scope": {
    "systems": ["market-admin"],
    "business_lines": ["客户端付费短剧"],
    "pages": ["项目"],
    "roles": []
  },
  "preconditions": [],
  "inputs": ["启用"],
  "expected": "仅返回启用、启用中的项目",
  "evidence_refs": [{
    "file": "<冻结的需求.md>",
    "sha256": "<来源文件哈希>",
    "line": 9,
    "quote": "<原文中的完整相关语句>"
  }],
  "uncertainties": [],
  "depends_on": [],
  "required_reviews": [],
  "review": {
    "status": "confirmed",
    "reviewer": "<实际审阅者>",
    "reason": "<原文怎样支持范围和预期>",
    "definition_revision": "<rules-check输出的定义版本>"
  }
}
```

`origin`分为explicit（原文明确）、inferred（推断）、extension（扩展）。后两者即使写confirmed，也必须有`review.confirmation_refs`，格式同evidence_refs，引用真实业务确认。需要图片等证据才能理解的规则，在`required_reviews`引用rules-init生成的审阅ID，审阅记录需包含文件、哈希、审阅者和结论。

`assessment`中适用维度标reviewed并写分析依据；不适用标not-applicable并解释。它影响整体完整性，不会强制给每条明确规则增加用户审批。`open_questions`通过rule_ids限定影响范围；未限定时影响全部规则。解决问题需保留resolution_ref、reviewer、reason，并将已解决内容真正合入规则，重新审阅定义。

依赖未审阅或不存在的规则会阻止相应规则确认。可按需提供`decision: {key, when, value}`：同范围同条件出现不同值会标记冲突；这只是结构化冲突检查，不声称自动识别所有自然语言矛盾。

## 生成输入

```json
{
  "title": "客户端项目状态",
  "metadata": {
    "rule_catalog": "<本轮工作流目录>/rules.json",
    "generate_from_rule_catalog": true,
    "target_system": "market-admin",
    "case_prefix": "CLIENT-STATUS"
  }
}
```

rule_catalog相对生成输入文件所在目录解析，也可用绝对路径。运行`npm run generate-cases -- generate --input <输入.json> --output <用例.json>`。同一场景不能混合不同适用范围的规则；未有规则依据的原子/知识扩展不会混入本流程。

## 绑定文件

新正式用例需先按[结构化测试方案](structured-test-design.md)完成test_design。仅生成规则核对文字不算设计就绪。绑定文件同时提供step_bindings，将每个步骤关联到真实动作和独立断言。

真实 HTTP 页面或交互绑定必须提供带观察证据的 `navigation`，业务动作单独放在 `actions`。导航门禁、观察记录格式及自动偏移的断言索引见[导航可靠性与回归测试方案](navigation-reliability.md)。绑定器自动建立 navigation → page-ready → business 的顺序；静态预检通过后仍需运行时确认页面身份。

```json
{
  "case_source_revision": "sha256:<生成用例文件的哈希>",
  "cases": [{
    "case_id": "<用例ID>",
    "scope": "<替换为与生成用例requirement_scope一致的对象>",
    "review": {"reviewer": "<实际审阅者>", "reason": "<动作进入何处、断言为何覆盖规则>"},
    "actions": [],
    "verification": {
      "level": "business",
      "bindings": [{
        "rule_id": "STATUS-ON",
        "kind": "positive",
        "assertion_indices": [],
        "review": {"reviewer": "<实际审阅者>", "reason": "<断言语义审核>"},
        "oracle": {"kind": "fixture", "rule_ids": ["STATUS-ON"], "description": "<独立预期来源>"}
      }]
    }
  }]
}
```

示例actions和assertion_indices为空，真实绑定必须补齐。正例需要独立的非空记录样本，边界、计算和导出继续沿用现有断言契约，不能仅靠页面打开或请求成功。项目页规则绑定到广告页、任意改预期、来源变化、缺确认或缺业务断言都会拒绝写出绑定文件。

`rules-check`的RULES_REVIEWED只表示已列规则完成审阅，不代表整个需求完整；同时检查inventory_complete、pending_dimensions、来源未覆盖行与图文审阅项。`--previous <旧规则.json>`比较规则定义并列出受影响case_ids，不自动继承以前的确认或执行结果。

## 兼容范围

新流程以`understanding_version: 1`显式启用，复用原有规则契约与断言校验。旧目录及既有业务用例保持原状；通用浏览器/API/数据库执行器未修改。工具无法仅凭引用和哈希证明自然语言理解正确，因此审阅者仍需对语义、页面范围和断言映射负责。
