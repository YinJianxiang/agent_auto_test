# 独立业务工具

- [client-pre-roi-refresh · 头条客户端付费单书剧当日预估 ROI 刷新](../docs/business-knowledge/control/bytedance/client-pre-roi-refresh.md) 支持离线预览和异步提交，使用后台地址。

工具实现、参数和命令清单均由本目录维护。`catalog.json` 只提供统一入口的命令映射；新增业务工具无需向流程核心增加判断分支。Agent按知识选择并调用工具，再使用已有能力核验结果。

业务任务优先通过[统一工具执行入口](../docs/runtime/tool-execution.md)调用刷账户与素材上传，自动关联任务、用例和步骤，回执写入对应需求的 `output/`。下列Python命令保留独立使用能力。

这里的 Python 包用于测试数据准备和业务系统任务触发，与 Playwright 主框架分开。先在仓库根目录安装 `requirements.txt`，再进入此目录运行模块：

```powershell
Push-Location ops-tools
python -m market_admin.sync_accounts --accounts 1866950572662791
python -m market_admin.seed_project_day --help
python -m market_job.trigger_account_classify --help
python -m market_job.trigger_standard_zhiqing_auto_delivery --ids 123 --dry-run
Pop-Location
```

| 命令 | 用途 | 目标 |
|---|---|---|
| `market_admin.sync_accounts` | 根据账号 ID 或 Excel 同步账户资料 | market-admin `syncAccountInfo/{account}`，会更新账户数据 |
| `market_admin.upload_material` | 上传 mp4，可选登记并提交审核 | market-admin `uploadVideo` / `add`，不自动过审或推送媒体 |
| `market_admin.bilibili_material` | B站搜索、下载校验，再复用上传工具 | 独立命令，不接入测试框架核心；可仅下载 |
| `market_admin.seed_project_day` | 历史账户分类 SQL 生成器，仅作配方参考 | 不直接连库；旧 SQL 不作为执行入口。新造数走[本项目数据工具](../docs/runtime/database-inventory.md)，不转交外部插件执行 |
| `market_job.trigger_account_classify` | 触发账户分类指标刷新任务 | market-job 账户分类 Job |
| `market_job.trigger_standard_zhiqing_auto_delivery` | **标准智擎版自动投放任务** | XXL handler `ttStdAutoDeliveryStartByRule`，规则表 `ad_tt_std_auto_delivery_rule` |
| `market_job.trigger_personal_auto_delivery` | 个人版自动投放任务 | market-job `deliveryStartByRule`，规则表 `ad_tt_auto_delivery_rule` |
| `market_job.trigger_bytedance_data_control` | 指定字节广告管控规则手动触发 | market-job `DataControlSchedule#process0`，规则表 `ad_data_control_rule` |

**“触发自动投放任务”在本仓库默认指“标准智擎版自动投放任务”。** 必须使用 `trigger_standard_zhiqing_auto_delivery` 和标准规则表 ID；个人版需要显式调用 `trigger_personal_auto_delivery`。两种规则 ID 不能混用。标准智擎版命令支持 `--dry-run`，它只核对 XXL handler，不发起任务；不带该参数会真实触发。

`market_admin/client.py`、`market_admin/excel.py` 和 `market_job/xxl_client.py` 是配套客户端/解析模块，不单独作为命令运行。账户同步保留这一套 Python 实现；旧的重复 JS 同步工具已删除。

工具单测：在 `ops-tools/` 目录执行 `python -m unittest discover -s tests -p 'test_*.py'`。测试使用模拟 HTTP/XXL 客户端，不触发真实任务。

字节管控统一工具名为 `bytedance-control-trigger`，通过 `npm run tool -- run` 关联任务/用例/步骤并保存回执，详见[指定规则手动触发](../docs/business-knowledge/control/bytedance/manual-trigger.md)。必须提供本轮规则ID及当前测试环境；`--base-url` 优先于 `MARKET_JOB_BASE_URL`，`--dry-run` 完全不发网络请求。返回 `OK` 仅表示异步入口应答，最终管控记录另行核验；超时或异常不自动重试。

## 素材上传

复用刷账户的本地 `MARKET_ADMIN_BASE_URL`、`MARKET_ADMIN_LOGIN_USER`、`MARKET_ADMIN_LOGIN_PASSWORD`、`MARKET_ADMIN_LOGIN_CODE`。在 `ops-tools/` 下调用：

```powershell
python -m market_admin.upload_material --file "<本地视频.mp4>" --metadata "<素材表单.json>" --out "<条目绝对路径/01-需求文档/工作流资料/准备证据/调用001.json>" --dry-run
```

`--dry-run` 只检查本地输入，不登录、不请求服务。实际执行去掉该参数并使用新的回执路径。省略 `--metadata` 时仅上传文件；登记时提供JSON对象，字段值为表单标量，至少明确 `bookId`、`sponsor`、`propertiesFirst`、`secondLevelLabel`、`suggestedChapterId`，其余如 `payFlag`、`viewRange`、`appName`、`adTargetType` 按实际业务填写，不内置业务默认对象。

工具固定 `sourceType=video`、`opt=add`、`auditStatus=0`，自动将上传响应填写为 `batchFileInfo`。回执保存文件摘要、目标、步骤响应和素材ID，不覆盖历史文件。业务失败或网络异常返回2；超时结果未知，核对远端后再决定后续操作，不自动重试。返回素材ID仍需核验保存、归属及审核状态。

插件命令 `material-upload` 使用逐项参数调用同一模块。业务选择与验证见[素材上传方法](../docs/business-knowledge/methods/material-upload.md)。这些单测模拟HTTP请求，不实际上传。

## B站拉取后上传（独立入口）

已登记统一工具名 `bilibili-material`，业务任务优先按[统一工具执行](../docs/runtime/tool-execution.md)调用，自动关联任务、用例、步骤并分配回执目录；下面的Python命令保留独立使用能力。

新入口只依赖现有 `requests` 和外部 `ffmpeg` / `ffprobe`（真实下载必须可用，不自动安装），不修改 Playwright Action、工作流、插件协议、共享登录客户端或现有上传命令。仅对有权下载和使用的视频操作；遵守来源平台的使用条款，不绕过风控。搜索结果不保证匹配书剧内容，不可将任意公开视频当作业务授权素材。

在 `ops-tools/` 下执行：

```powershell
# 本地参数检查：不访问B站、不登录、不上传；也会写新回执
python -m market_admin.bilibili_material --keyword "授权样本关键词" --count 2 --out "<条目绝对路径/01-需求文档/工作流资料/准备证据/拉取001.json>" --dry-run

# 只下载并校验，不访问业务系统（使用新的回执路径）
python -m market_admin.bilibili_material --keyword "授权样本关键词" --count 2 --out "<条目绝对路径/01-需求文档/工作流资料/准备证据/拉取002.json>" --download-only

# 拉取并上传，可选使用与 upload_material 相同的登记表单
python -m market_admin.bilibili_material --keyword "授权样本关键词" --count 2 --metadata "<素材表单.json>" --out "<条目绝对路径/01-需求文档/工作流资料/准备证据/拉取003.json>"
```

- `--keyword` 可重复，按明确关键词有限搜索，不随机抓取其他主题，不切换抖音。
- 默认时长 `30~300` 秒、分辨率 `720x1280,1280x720`、视频码率下限 `516 kbps`、文件上限 `500 MB`。分别通过 `--min-duration` / `--max-duration`、`--resolution`、`--min-bitrate` / `--max-bitrate`、`--max-mb` 调整；码率上限 `0` 表示不限。
- 视频流码率无法测得且设置了码率筛选时拒绝该文件，不用音视频总码率冒充；取消码率筛选可用 `--min-bitrate 0 --max-bitrate 0`。
- `--max-candidates` 默认50，最大500，限制下载候选预算；数量不足返回2，状态 `partial`，不无限补抓。下载/校验失败以及后台明确拒绝“视频已存在”可换下一候选；其他上传/登记失败或结果未知立即停止，绝不自动重放业务请求。
- B站首页预热会话后依次调用搜索、详情、播放地址接口；时长、尺寸预筛后流式下载，必须用 FFmpeg 真正封装 MP4，再用 FFprobe 校验尺寸、视频码率和实际时长。分段视频不合并，不使用改后缀伪装 MP4，不绕过登录或平台访问限制。
- `--ffmpeg` / `--ffprobe` 可指定可执行文件路径。省略 `--metadata` 只上传文件；传入时登记并提交审核，但不自动过审、改库、造消耗、转三方、写排行榜或媒体推送。
- 回执旁创建 `<回执名>-files/`，保存下载文件、逐文件上传回执；保留来源BVID、来源URL、实测参数、SHA-256及素材ID。拒绝复用已有回执或配套目录，不自动删除素材文件。主回执逐项落盘，最终 `completed-not-verified` 不是业务验收结论；远端保存、归属和审核状态仍需另行核验。
- 该入口的 `--dry-run` 与外部旧流水线含义不同：这里完全不发网络请求。当前只做离线模拟单测，真实平台可用性、限流及当前业务环境适配需另外验证。

### 快手管控定向触发

在 `ops-tools/` 下运行 `python -m market_job.trigger_kuaishou_data_control --rule-id 993123 --out <新回执路径>`。
工具使用配置的 XXL-JOB 管理端，核对任务 `1350` 和 Handler `DataControlKsSchedule`，
通过 executorParam 传入规则 ID。多条规则可重复传入 `--rule-id` 或以逗号分隔。
`--dry-run` 仅检查本地参数。回执中的 submitted-not-verified 表示调度已受理，业务结果以最终管控记录为准。
