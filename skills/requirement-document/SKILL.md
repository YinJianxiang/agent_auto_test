---
name: requirement-document
description: 读取 TAPD 需求或钉钉在线文档，包含 TAPD 正文关联的钉钉链接；通过当前项目 CLI 获取结构化证据。
---

在项目根目录执行：

```powershell
npm run requirements -- fetch --url "<TAPD或钉钉文档链接>" --title "<需求短名>"
```

默认写入 `output/<需求编号_短名>/01-requirement/v001/document.json`，后续快照递增。显式 `--output` 可用于隔离自测；图片及附件下载到 `<输出文件>.assets/`，也可用 `--assets-dir <目录>` 指定位置。`--max-documents 20` 限制递归关联文档数量；循环链接会去重。与已有快照比较时增加 `--previous <上次输出.json>`。

运行时依赖本包的 Node.js、npm 依赖及已安装并登录的 DWS CLI。项目 `.env` 可配置 `DINGTALK_CLI_PATH` 和 `DINGTALK_CLI_PROFILE`；未指定 profile 时仅采用唯一 `isOrgCurrent=true` 账号，否则报告缺口。节点先核对类型并解析 dlink，再读取完整 JSONML；原始结构随输出资产保存，未支持节点保持待审阅。旧 MCP/Bridge 地址不再使用。详见 [钉钉 CLI 接入](../../docs/runtime/dingtalk-cli.md)。

检查输出的 `operation=requirement_document_fetch`、顶层 `status`、每个 `requirement_documents[].status` 和 `warnings`：

- `READY_FOR_CODEX`：已取得所请求正文；图片链接仍需按 warnings 单独查看。
- `PARTIAL`：关联文档失败或正文截断；仅分析已取得的范围，列明缺口。
- `FAILED` / `UNSUPPORTED`：未取得可用正文／链接不支持，不能声称已读。

`status` 只描述正文获取；另读 `analysis_readiness`、`review_items` 和 `assets`，完成以下审阅后再整理规则：

1. 对照 `requirement_documents[].fragments` 的来源文档、行号与哈希梳理正文。表格、HTML单元格和流程图保留原文，实际核对行列、合并关系和图示条件，不能只用关键词提取规则。
2. 对 `assets[].status=downloaded` 的图片调用当前 Agent 可用的图片查看工具；附件使用相应格式解析器。记录资产ID、SHA256和实际看到的内容；没有视觉/解析能力、权限或文件下载失败的项保持待审阅。
3. 来源出现分页、截断、嵌套读取上限时，报告未取得范围；本工具不会假定服务未声明的分页参数。普通外链也列为待审阅，不默认视为没有需求内容。
4. 按来源逐条整理明确规则、页面范围、输入、预期和未确认项。原型、正文或关联说明冲突时记录冲突；含未确认范围的项不能直接绑定为正式验收。JSONML中的删除线以`<del>`保留，出现`strikethrough`审阅项时需结合上下文核对有效性；不得把划删除线的文字直接当成有效验收要求，也不自动删除原文或将其一律判为需求作废。
5. `changes` 按正文版本哈希标明变化；签名图片URL过期参数变化不算业务需求变化。没有版本前后快照时不能声称已完成版本回归。

`TEXT_AVAILABLE` 仅表示正文可供分析，`NEEDS_REVIEW` 表示还有证据缺口或图文审阅事项；均不代表业务规则已确认，也不自动生成可执行用例。错误附件包含本地定义的 `error_detail.message` 和恢复建议，报告时使用它们，不输出授权URL或原始传输异常。

退出码依次为成功 0、部分 1、失败或不支持 2。整理需求时引用正文来源，区分明确规则与推断。凭证只通过本地配置提供；错误或权限不足不通过改用未授权身份规避。

## 从证据到规则与用例

需要生成正式业务用例时，先建立结构化规则清单：

```powershell
npm run requirements -- rules-init --evidence .test-workbench/requirements/document.json --output .test-workbench/requirements/rules.json
npm run requirements -- rules-check --file .test-workbench/requirements/rules.json --output .test-workbench/requirements/rules-review.json
```

`rules-init`只冻结来源和建立审阅清单，不把关键词或段落自动当成已确认规则。由当前Agent阅读全部相关正文和原型后填写规则。结构与绑定文件示例见项目内 [规则理解流程](../../docs/requirement-understanding.md)；发布包同一路径包含该说明。

每条规则填写适用系统/业务线/页面/角色、前置条件、输入、明确预期及原文行号和SHA256。角色等未规定的限制不得自行补充。文档已明确的规则可由Agent记录语义审阅及定义版本，无需逐条重复询问用户；推断或扩展必须保留业务确认的本地证据。只向用户确认实际缺失、冲突、歧义的内容，不能把“继续执行”记为具体业务确认。

按需审阅角色、主/异常流程、字段约束、状态、权限、数据依赖、跨系统关系；不适用的维度写明原因，不强行造规则。为规则填写review.definition_revision，修改范围、预期或来源后重新审阅。`rules-check --previous <旧规则清单>`给出规则变化及受影响的历史用例，不继承旧通过结论。

通过规则目录生成后使用 `npm run cases -- bind --input <生成用例.json> --bindings <动作与断言审核.json> --output <绑定用例.json>`。正式绑定检查当前来源和规则确认、用例设计版本、声明页面范围、独立预期及断言映射；待确认项保持无动作测试方向。绑定成功仍不是执行通过。当前兼容旧版规则目录，原有用例不会被自动重新确认或重写。
