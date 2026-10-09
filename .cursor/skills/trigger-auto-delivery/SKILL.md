---
name: trigger-auto-delivery
description: >-
  Triggers Toutiao standard-zhiqing (std) full-auto delivery rules via XXL
  ttStdAutoDeliveryStartByRule (ad_tt_std_auto_delivery_rule). Also supports
  legacy personal auto-delivery via doJob deliveryStartByRule
  (ad_tt_auto_delivery_rule). Use when the user asks to 触发自动投放, 标准智擎自动投放,
  全自动规则, ttStdAutoDeliveryStartByRule, or test std auto delivery by rule id.
---

# 触发自动投放规则

**默认走标准智擎全自动**，不是个人自动投放。

| mode | 规则表 | 触发方式 |
|---|---|---|
| `std`（默认） | `ad_tt_std_auto_delivery_rule` | XXL `ttStdAutoDeliveryStartByRule` + `{"ids":"..."}` |
| `personal` | `ad_tt_auto_delivery_rule` | `doJob` → `TtAutoDeliveryService#deliveryStartByRule` |

**不要现场拼 HTTP。** 始终执行 `python -m market_job.trigger_auto_delivery`。

## 原因备忘（曾踩坑）

曾误用 `personal` 的 doJob，导致 id=11 打到 `ad_tt_auto_delivery_rule`（甚至是已删除短篇规则），而用户要的是 `ad_tt_std_auto_delivery_rule.id=11`（syhplay「测试1」）。默认必须是 `std`。

## 前置

- 工作目录：仓库根目录 `agent-auto-test`
- 依赖：`pip install -r requirements.txt`
- `.env` 配置 XXL（std 模式需要）：

```text
XXL_JOB_ADMIN_BASE_URL=http://192.168.1.72:8678/xxl-job-admin
XXL_JOB_ADMIN_USER=...
XXL_JOB_ADMIN_PASSWORD=...
```

- personal 模式可选：`MARKET_JOB_BASE_URL=http://192.168.0.215:9099/market-job`

缺 XXL 账号时停，提示补 `.env`，不要追问明文密码写进对话。

## 工作流

```
Task Progress:
- [ ] Step 1: 确认规则 ID 与 mode（默认 std）
- [ ] Step 2: 执行 trigger_auto_delivery
- [ ] Step 3: 汇报受理结果
```

### Step 1

| 用户意图 | 参数 |
|---|---|
| 标准智擎 / 全自动 / 截图任务 1242 / `ttStdAutoDeliveryStartByRule` | 默认，或 `--mode std` |
| 个人自动投放 / 旧规则表 | `--mode personal` |
| 只想确认会打到哪个 Job | 加 `--dry-run`（仅 std） |

规则 ID：

- std → `ad_tt_std_auto_delivery_rule.id`
- personal → `ad_tt_auto_delivery_rule.id`

不是 XXL 任务 ID。

### Step 2

标准智擎（默认）：

```bash
python -m market_job.trigger_auto_delivery --ids 11 --out .artifacts/trigger_auto_delivery_result.json
```

先解析不触发：

```bash
python -m market_job.trigger_auto_delivery --ids 11 --dry-run
```

个人自动投放（旧）：

```bash
python -m market_job.trigger_auto_delivery --mode personal --ids 11 --out .artifacts/trigger_auto_delivery_result.json
```

std 接口（脚本封装）：

1. `POST {XXL}/login`
2. `POST {XXL}/jobinfo/pageList`（`executorHandler=ttStdAutoDeliveryStartByRule`）
3. `POST {XXL}/jobinfo/trigger`（`executorParam={"ids":"11"}`）

成功：HTTP 200 且返回 `code=200`。

### Step 3 汇报

```
触发自动投放：受理成功
mode：std
规则表：ad_tt_std_auto_delivery_rule
handler：ttStdAutoDeliveryStartByRule
规则 ID：11
结果文件：.artifacts/trigger_auto_delivery_result.json
```

## 失败处理

| 现象 | 处理 |
|---|---|
| 缺少 XXL 登录账号 | 停；补 `.env` |
| 未找到 handler | 停；检查 XXL 执行器「智投Job」是否注册 `ttStdAutoDeliveryStartByRule` |
| 用户说打错表 | 确认是否误用 `--mode personal`；默认应为 std |
| 受理成功但批创失败 | 属业务问题（素材/账户等）；不要重复狂触发 |

同一规则 ID 自动重试最多 **一次**。
