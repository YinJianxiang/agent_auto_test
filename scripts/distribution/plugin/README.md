# Agent Auto Test — DSH 插件

安装后，DSH 会获得 `auto_test_setup`、`auto_test_guide`、`auto_test_command` 三个原生工具。无需把测试引擎目录设成 DSH 工作区。

## 安装

适配已核对的 DSH 0.2.1-rc.2 插件 bundle / tools 接口，需要 Node.js 24+、网络及 DSH 本地执行权限。在已有的、可由 CLI 管理的 Profile 中安装本地包：

```powershell
dsh plugin --profile web add "C:\Downloads\agent-auto-test-dsh-0.1.0.tgz"
```

将 `web` 换成实际 Profile，然后重启该 Profile。Electron 管理的 `desktop` Profile 不接受这条 CLI 命令，请使用宿主提供的插件包管理入口；不要手工修改正在运行的 desktop Profile。

## 首次使用

在 DSH 打开实际项目目录，发送：

```text
使用 auto_test_setup 安装当前工作区的测试依赖，再读取 auto_test_guide 的 workflow。
本次需求：<需求链接>。先冒烟；按用户授权准备数据和执行，依据实际结果报告。
```

`auto_test_setup` 自动准备 Chromium 和隔离的 Python requests 依赖。npm 依赖由插件包管理器安装。引擎及本地配置位于当前工作区 `.test-workbench/agent-auto-test/`，业务报告从当前工作区 `output/index.html` 进入，沿用工具返回的分类条目路径，在 `04-测试报告/` 查看该条目报告。安装不会复制开发者登录态、数据库、源码路径或测试历史。

业务使用前，参照工具返回的 `.env.example` 填写本机 `.env`，并按 workflow 配置项目/环境。钉钉操作需要另外安装 DWS 并登录；TAPD、数据库和媒体账号需具有实际权限。配置缺失会报告具体缺口，本地浏览器示例不依赖这些业务集成。

```text
auto_test_command command=demo args=[]
auto_test_guide topic=knowledge
auto_test_guide topic=control-testing
auto_test_command command=knowledge args=["search","--query","快手管控"]
auto_test_command command=agent args=["init","--url","<需求链接>","--goal","<授权范围>"]
auto_test_command command=account-sync args=["--accounts","<账户ID>"]
```

插件包是 DSH 安装用 `.tgz`，不是独立工作区 `.zip`。如需数据库能力，在 setup 返回的 `engine` 目录按 `docs/runtime/database-inventory.md` 使用项目 CLI `npm run --silent data -- --help`，不要在宿主目录或插件根目录运行。没有新增直写数据库的插件工具。`auto_test_setup` 不自动连接数据库；无关用例无需检查 Redis。

参数必须是数组，工作目录始终取当前 DSH 会话；工具不会拼接 shell 命令。命令结果含退出码、完整本地日志路径及限长摘要。取消或失败后先核对 Run，按 `agent next` 的指引继续。

升级插件后，旧引擎若与新包不同，会保留原配置及证据并提示版本变化；新工作区可直接使用新版本。不要覆盖旧运行目录来消除版本提示。CLI/浏览器自检通过不等于真实业务或模型决策已通过。
