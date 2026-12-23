---
name: requirement-document
description: 读取 TAPD 需求或钉钉在线文档，包含 TAPD 正文关联的钉钉链接；通过当前项目 CLI 获取结构化证据。
---

在项目根目录执行：

```powershell
npm run requirements -- fetch --url "<TAPD或钉钉文档链接>" --title "<需求短名>"
```

默认写入[当前条目](../../docs/runtime/output-layout.md)的 `01-需求文档/v001/document.json`，后续快照递增；用返回路径定位，不根据标题重拼目录。规则和审阅文件放在该条目的 `01-需求文档/工作流资料/`。显式 `--output` 可用于隔离自测；图片及附件下载到 `<输出文件>.assets/`，也可用 `--assets-dir <目录>` 指定位置。`--max-documents 20` 限制递归关联文档数量；循环链接会去重。与已有快照比较时增加 `--previous <上次输出.json>`。

运行时依赖本包的 Node.js、npm 依赖及已安装并登录的 DWS CLI。项目 `.env` 可配置 `DINGTALK_CLI_PATH` 和 `DINGTALK_CLI_PROFILE`；未指定 profile 时仅采用唯一 `isOrgCurrent=true` 账号，否则报告缺口。节点先核对类型并解析 dlink，再读取完整 JSONML；原始结构随输出资产保存，未支持节点保持待审阅。旧 MCP/Bridge 地址不再使用。详见 [钉钉 CLI 接入](../../docs/runtime/dingtalk-cli.md)。

检查输出的 `operation=requirement_document_fetch`、顶层 `status`、每个 `requirement_documents[].status` 和 `warnings`：

- `READY_FOR_CODEX`：已取得所请求正文；图片链接仍需按 warnings 单独查看。
- `PARTIAL`：关联文档失败或正文截断；仅分析已取得的范围，列明缺口。
- `FAILED` / `UNSUPPORTED`：未取得可用正文／链接不支持，不能声称已读。

`fetch` 同时生成 `document.json.review/README.md` 和逐篇 Markdown 正文。先核对父子文档与待审阅清单。嵌入引用逐项记录块 ID、资源 ID 和正文位置；资源 ID 不是子文档地址。未解析时到原文对应节点尝试打开关联内容，并按同一入口读取；仍缺失时注明所影响的规则和用例。

### 嵌入附件/子文章的补充获取流程

父文档中的“子文章”或“定向配置”等引用不一定会被 `fetch` 自动递归，也不一定出现在 `dws doc +media-list`。必须先解析 `document.json.assets/document-1.jsonml.json`（或对应文档的 JSONML）中引用块的真实结构，并区分：

- `card` / `type=text/html` 且带文件名和 `resourceId`：这是可下载的附件卡片。优先复用同一父文档 `nodeId`，执行 `dws doc +media-download --node <父文档ID> --resource-id <JSONML中的resourceId> --output <工作目录相对路径> --format json`，检查 `status=success`、`verified=true`、`localPath` 和 `sizeBytes>0`。
- `tag` / `metadata.type=application/x-alidocs-plugin-attachment` 且只有 `metadata.id`：这是插件/内嵌引用标识，不可把 `metadata.id` 猜作 `nodeId`、`resourceId` 或拼接下载 URL；`media-list` 未返回时也不能据此判定内容不存在。应在原文对应位置打开该引用，取得真实 `alidocs` 文档链接或附件下载入口，再用 `dws doc +fetch --node <实际链接>` 或经验证的媒体下载入口读取。
- 只有块 ID、资源 UUID 或未解析的插件标识而没有真实文档地址时：保持 `review_items` 为 `pending`，记录块 ID、标识、正文行号及影响范围；不得用标题搜索猜测子文章，也不得把同章节其他原型/附件替代它。必要时可让用户提供该引用的独立链接或截图。

下载或读取后必须保存真实 node/resource ID、父文档归属、文件名/类型、回执中的 `verified` 与本地文件哈希；`media-list` 仅作为辅助发现，不是附件存在性的唯一依据。

嵌入节点明确返回钉钉文档地址时会自动递归读取，复用普通链接的去重和上限。仅返回块或资源 ID 时，可用 `--reference-links <映射.json>` 补充已核实的链接，格式为 `{"<块ID或资源ID>":"https://alidocs.dingtalk.com/i/nodes/<文档ID>"}`；不把资源 UUID 猜作节点 ID。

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
npm run requirements -- rules-init --evidence "<本次返回的文档路径>" --output "<本轮工作流目录>/rules.json"
# 填写并审阅规则后执行
npm run requirements -- rules-check --file "<本轮工作流目录>/rules.json" --output "<本轮工作流目录>/rules-review.json"
```

`rules-init`只冻结来源和建立审阅清单，不把关键词或段落自动当成已确认规则。由当前Agent阅读全部相关正文和原型后填写规则。结构与绑定文件示例见项目内 [规则理解流程](../../docs/requirement-understanding.md)；发布包同一路径包含该说明。

每条规则填写适用系统/业务线/页面/角色、前置条件、输入、明确预期及原文行号和SHA256。角色等未规定的限制不得自行补充。文档已明确的规则可由Agent记录语义审阅及定义版本，无需逐条重复询问用户；推断或扩展必须保留业务确认的本地证据。只向用户确认实际缺失、冲突、歧义的内容，不能把“继续执行”记为具体业务确认。

按需审阅角色、主/异常流程、字段约束、状态、权限、数据依赖、跨系统关系；不适用的维度写明原因，不强行造规则。为规则填写review.definition_revision，修改范围、预期或来源后重新审阅。`rules-check --previous <旧规则清单>`给出规则变化及受影响的历史用例，不继承旧通过结论。

通过规则目录生成后使用 `npm run cases -- bind --input <生成用例.json> --bindings <动作与断言审核.json> --output <绑定用例.json>`。正式绑定检查当前来源和规则确认、用例设计版本、声明页面范围、独立预期及断言映射；待确认项保持无动作测试方向。绑定成功仍不是执行通过。当前兼容旧版规则目录，原有用例不会被自动重新确认或重写。
