# 字节广告管控：指定规则手动触发

适用 **DataControl 字节广告管控**，规则表为 `ad_data_control_rule`。不用于广点通管控、自动暂停/删除或标准智擎自动投放。手动入口由用户明确提供；本工具只提交请求，不负责造数、建规则或验证执行结果。

## 统一入口

工具名：`bytedance-control-trigger`；模块：`market_job.trigger_bytedance_data_control`。

按[统一工具执行](../../../runtime/tool-execution.md)保存请求 JSON，再运行 `npm run tool -- run --input <请求文件>`：

```json
{
  "tool": "bytedance-control-trigger",
  "context": {
    "requirement_dir": "output/01-需求测试/<年月>/<已有需求目录>",
    "task_id": "<本轮任务ID>",
    "case_id": "<本轮用例ID>",
    "step_id": "<触发步骤ID>"
  },
  "args": ["--ids", "<本轮规则ID>", "--base-url", "https://<当前测试环境域名>/market-job", "--dry-run"],
  "timeout_ms": 90000
}
```

替换真实任务范围和规则ID。`--dry-run` 完全离线，只校验参数、生成目标和新回执；不登录、不访问 XXL 或 market-job。实际触发时去掉该参数并创建新的工具调用。统一入口自动追加 `--out`，不要在 args 中重复指定。

## 参数与环境

- `--ids` 必填，支持空格或逗号分隔的多个ID，去重；仅接受 Java Integer 正整数。空ID、0、负数、全量参数和任意路径均拒绝，不提供全量触发入口。
- `--base-url` 接受当前测试环境域名或 `/market-job` 服务根地址，优先于本地 `.env` 的 `MARKET_JOB_BASE_URL`。无配置时报错，不回退到开发者地址。UI域名与 Job 配置不一致时，根据本次任务明确的测试环境传入覆盖地址；工具不猜环境、不修改全局配置。
- `--timeout` 为 HTTP 请求超时，默认60秒；它不是后台执行耗时或业务观察期限。
- `--out` 为新的 JSON 回执，直接调用时必填；历史回执不可覆盖。统一入口另存任务、用例、步骤、时间及调用日志。

直接调用（在 `ops-tools/` 目录）：

```powershell
python -m market_job.trigger_bytedance_data_control --ids <本轮规则ID> --base-url https://<当前测试域名>/market-job --dry-run --out <本轮新回执绝对路径>
```

目标固定为：

```text
GET /market-job/api/doJob/DATACONTROL/com.dz.glory.job.schedule.DataControlSchedule%23process0:<本轮规则ID>
```

多ID采用下划线连接，如 `1_2`，作为 `process0(String)` 的**单个参数**；不能把逗号直接放进 URL，因为 doJob 反射入口把逗号拆成多个方法参数。此处数字仅解释格式，不是可触发的业务规则。

## 回执与恢复

请求前持久化 `dispatching` 回执；只发送一次，不跟随重定向、不自动重试。HTTP 200 且响应为 `OK`（或 JSON 字符串 `"OK"`）时标记 `submitted-not-verified`。其他响应、网络异常或中断保留结果不确定状态及 `reconciliation_required`；硬终止可能留下 `dispatching`，也必须先核对现场。回执不保存凭证、原始异常或意外响应正文。

`OK` 只表示异步触发入口返回，**不证明指定规则存在、执行完成或关停成功**。工具退出0和统一入口的 `SUCCEEDED` 均不替代业务验收。最终核对仍按[DataControl 方法](README.md)关联本轮规则ID、对象ID及触发后时间窗口；不要只按规则ID混入历史记录。反例必须满足独立样本及完整观察窗口要求。

本工具不启动/修改调度计划，不轮询内部队列，不直接写规则或最终记录。只传本轮已授权的规则ID，不照搬示例或历史规则ID。超时、异常或中断后先核对远端结果；不要换回执文件立即重放请求。
