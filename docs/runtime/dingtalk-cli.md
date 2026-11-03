# 钉钉 CLI 接入与报告投递

钉钉需求读取已改为 DWS CLI，旧 `DINGTALK_MCP_URL`、`DINGTALK_DOC_BRIDGE_URL` 不再使用，也不再依赖 MCP SDK。TAPD 仍使用现有 OpenAPI。DWS 内部传输协议由 DWS 自身管理。

先安装 DWS 并使用 `dws auth login` 登录，用 `dws profile list --format json` 核对组织账号。在项目本地 `.env` 配置：

```dotenv
# 可选，默认从 PATH 查找。Windows npm 安装会解析到 vendor/dws.exe。
# 指定路径时使用原生可执行文件（或 Node.js CLI 入口），不使用 cmd/ps1 包装。
DINGTALK_CLI_PATH=
# 建议固定为 profile list 返回的 profile；省略时仅采用唯一 isOrgCurrent=true 账号。
DINGTALK_CLI_PROFILE=
# 以下二选一；配置即授权向该对象自动投递本项目后续执行报告。
DINGTALK_REPORT_TO=
DINGTALK_REPORT_USER_ID=
REQUIREMENT_FETCH_TIMEOUT_SEC=60
```

姓名/花名由 DWS 唯一解析，重名即停止；userId 必须来自同一 profile 的真实通讯录结果。未配置收件人时仍执行测试并生成本地报告，通知状态为 `not-configured`。

需求入口保持不变：

```powershell
npm run requirements -- fetch --url "<需求链接>" --output .test-workbench/requirements/document.json
```

读取时核对节点类型并解析 dlink，调用 `doc +fetch --scope full --detail full`。JSONML 转换保留表格的 rowspan/colspan、图片与链接；`--output` 对应资产目录保存原始 JSONML 和哈希。分页、失败子项及截断保留为 PARTIAL；嵌入附件等未支持节点进入待审阅清单。图片引用保留，下载失败及需要认证的资源保持未审阅，不将正文成功当作图文已读。

钉钉 JSONML 正文图片由与正文相同的 DWS profile 和解析后的真实 nodeId，通过 `doc +export --export-format docx` 取得。每篇文档只发起一次授权导出，从文件内提取图片；不复制 Cookie/token，不匿名请求受保护的 `img.src`。通用 HTTP 下载器继续处理其他来源的公开或签名地址。

导出文件保存在本次资产目录，输出目录需在当前工作目录内。读取器核对导出回执、文件路径和大小，并限制压缩包、单个解压部件及总解压大小。图片按 DOCX 关系引用顺序和每张图前的正文文字与原始 JSONML 对齐；数量或文字不一致返回 `ASSET_EXPORT_SOURCE_MISMATCH`，不按文件名或数量强行配图。当前适配 DWS 的 WordprocessingML/DrawingML 导出结构，不支持的图形结构保持失败待审阅。导出失败按文档缓存，不为每张图重复导出或回退匿名下载。

资产 `provenance` 保存导出文件、SHA256、源节点、图片序号和关系ID，用于本地溯源。导出需要当前身份具备相应下载能力；读取权限与导出权限可能不同，失败时保留正文和明确错误，不自行改权限。服务也可能用302跳转到HTTP 200的“暂无权限访问”PNG；已确认的提示图指纹返回 `ASSET_PERMISSION_PLACEHOLDER`、`status=failed`，响应文件仅保留在 `diagnostic_file`，不得作为原型审阅。指纹不能识别所有未来提示图，实际图文审阅仍必需。

`analysis_readiness.assets` 单独报告 `NOT_REQUIRED`、`INCOMPLETE` 或 `DOWNLOADED_NOT_REVIEWED` 及资产数量；顶层 `READY_FOR_CODEX` 继续只表示正文取得。不同图片地址返回同一内容时，`DUPLICATE_IMAGE_CONTENT_REQUIRES_REVIEW` 仅提示核对，合法重复图片不因此失败。`transport` 仅记录授权方式/命令，或HTTP主机、状态、内容类型，不记录签名参数或授权头。下载成功不等于图文已审阅或规则已确认。

共用 `executeRun` 在真实执行结束（包括错误）后尝试生成报告并投递，覆盖 `npm run execute`、Agent 执行入口和调用该执行器的脚本。dry-run 不生成投递。测试断言失败不会因为通知成功而变为通过；执行前即失败时，报告呈现实际保存状态，不能宣称已执行。

通知发送结果摘要及完整 HTML 报告附件，附件内嵌可读取的本地截图；未附的本地证据明确标注。原始截图可能包含业务数据，配置收件人前需确定其属于本次报告的接收范围。

通知正文使用纯文本中文摘要，按报告完整统计表读取“本次计划、已结束、通过、失败”等数值，不从关键词筛选表头或截取前若干行。未取得完整数字时明确提示未取得统计，不补零；摘要只代表本次 Run，不将其他批次或任务标题中的总数作为本次执行数量。HTML 附件实际渲染标题、表格、列表和强调，正文 HTML 转义，保留完整用例明细及截图。

已有 Run 可只导出并投递，不重跑业务：

```powershell
npm run notify:dingtalk -- --run .test-workbench/runs/<Run ID>/run.yaml
```

回执保存在该 Run 的 `dingtalk/`，按 profile、收件人及报告内容哈希隔离，分别记录摘要和附件。发送前保存状态、每部分使用固定幂等键并查询 `openTaskId`；只有返回消息和会话 ID 才标记 delivered。状态不明、失败或进程中断后再次调用只查询已知任务，不自动重发；无任务 ID 时需人工核对。并发锁存在时返回 busy，进程异常留下的锁也需核对后处理。报告内容变化会产生新的投递版本。

通知异常不覆盖测试结果和退出码。可用 `npm run notify:dingtalk` 检查独立通知结果；非 delivered 返回非零退出码。CLI 原始错误、登录凭证不写入报告回执。Node 测试进程及继承测试上下文的子进程跳过真实消息发送，离线测试通过注入 CLI 夹具验证。

发布包包含适配器、配置示例与离线 CLI 夹具，不包含 DWS 二进制、登录态、个人收件配置或运行证据。`requirements:smoke` 验证进程调用及证据结构，不代表真实钉钉权限或发送已验证。
