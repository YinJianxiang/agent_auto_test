# Windows 试用包

运行 `powershell -NoProfile -File scripts/distribution/package.ps1`，在 `.artifacts/releases/` 生成独立目录、ZIP 和 ZIP SHA256。构建脚本不读取 `.env`、登录态或业务配置，采用 `core/`、`tools/` 与发布模板的文件白名单。

模板源位于 `scripts/distribution/template/`。发布包保留现有 CLI，增加 setup.cmd、harness.cmd、doctor 和本地浏览器 demo。首版需要 Node.js 24+ 以及联网安装依赖与 Chromium；不包含模型客户端、模型账号或 MCP 服务。

验证应在 ZIP 解压后独立运行 npm ci、doctor、demo:dry-run 和 demo，检查真实截图及报告。测试后的目录会包含本地运行产物，不应直接用于二次发布；应重新运行打包脚本生成干净 ZIP。

当前为受控试用版。源码仍有部分业务术语和 Market 默认回退；公开发布前需完成通用化和许可证审查。npm audit 检测到现有 xlsx 0.18.5 的高危记录（原型污染及 ReDoS，当前 npm 依赖无自动修复），Excel 输入能力在解决依赖问题前只用于可信文件。后续还需验证真实项目接入与 DeepSeek 客户端端到端操作。
