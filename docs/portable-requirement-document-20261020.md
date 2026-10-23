# 钉钉需求读取独立打包验证

2026-10-20：读取器已纳入 agent-auto-test。直接钉钉文档和 TAPD 关联钉钉文档统一使用 `npm run requirements -- fetch --url "<链接>" --output <文件>`。原有 `analyze --tapd-url` 保持原行为。

发布包包含 Node.js MCP 客户端依赖声明及锁文件、读取源码、项目内 Skill、AGENTS.md 入口、配置示例和本地模拟 MCP 自检。目标机器配置自己的 `DINGTALK_MCP_URL` 后直接调用远端文档 MCP，无需 change_analyze 项目、Python 环境或本地 Bridge。已有 HTTP Bridge 可选兼容。

## 验证结果

- 8项测试通过：真实 SDK 协议握手及调用、链接去重、TAPD 外链展开、关联失败、缺配置、空正文、错误输出不携带传输异常中的凭证、截断及图片限制、Bridge 兼容。
- 实际授权钉钉文档读取成功：READY_FOR_CODEX、FETCHED、正文1228字符。图片链接保留，未将其标为已查看。
- 将 ZIP 解压到系统临时目录，独立执行 npm ci，所有 npm 依赖解析至临时目录。
- 从发布目录以外的 cwd 调用实际 CLI，模拟 MCP 文档读取成功；doctor 全项通过。
- 68个发布文件的 SHA256 与清单一致；发布清单不包含 .env、登录态或运行快照。

这验证了不同目录下的独立安装和运行，尚未在另一台物理机器或 DeepSeek Harness UI 中验收。目标机器仍需要 Node.js 24+、网络和有效文档授权；setup.cmd 负责安装依赖及 Chromium。

## 产物

- `.artifacts/releases/agent-auto-test-1792462891212.zip`
- 同名 `.zip.sha256`
- `.artifacts/releases/portable-document-verification-20261020.json`

成功退出0；部分正文/关联文档失败退出1；无可用正文或不支持的链接退出2。READY_FOR_CODEX仅表示正文已读取，图片、未定义业务规则等仍需独立审核。没有更改业务测试执行框架或现有用例。
