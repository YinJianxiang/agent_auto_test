---
name: trigger-account-classify
description: >-
  Triggers market-job account classification metric refresh and labeling via
  TtAccountClassifyMetricV2Schedule / refreshAllAccountMetrics. Use when the user
  asks to 触发账户分类, 账户分类打标, 刷新账户分类指标, 跑 syhplay 账户分类,
  TtAccountClassifyMetricV2Schedule, or test 客户端-免费短剧 account classify.
---

# 触发账户分类打标

调用测试环境 `market-job` 的 `doJob`，执行账户分类 **指标刷新 + 规则打标**（XXL 任务 890 / `TtAccountClassifyMetricV2Schedule`）。

**不要现场拼 HTTP。** 始终执行 `python -m market_job.trigger_account_classify`。

## 重要限制

**不支持**按 `ad_tt_auto_delivery_account_rule_new.id` 触发。Job 只认：

| 参数 | 含义 |
|---|---|
| `plineForm` | 业务线 alias；空=全部 |
| `skipFreeze` | `true` 时忽略冻结期，照样改标签 |

规则仍按 **creator + pline_form + status=1** 全量加载。要「只测一条规则」，只能先关掉同人同业务线其它启用规则，再按业务线跑。

## 前置

- 工作目录：仓库根目录 `agent-auto-test`
- 依赖：`pip install -r requirements.txt`
- 可选 `.env`：`MARKET_JOB_BASE_URL`（默认 `http://192.168.0.215:9099/market-job`）

接口**不需要登录**。用户只给规则表数字 id 时，说明不支持，改要 `plineForm`。

造数验标时：只改 `ad_advertiser_hm_project_day` 指标，**禁止**手写 `classify_labels`，**禁止**默认清 `freeze_expire_time`。用户没说解冻 / 跳过冻结时，不要 `--skip-freeze`。造完后用本 Skill 触发 Job 打标（见知识整理 §6）。

## 工作流

```
Task Progress:
- [ ] Step 1: 确认 pline / skipFreeze
- [ ] Step 2: 执行 trigger_account_classify
- [ ] Step 3: 汇报受理结果
```

### Step 1: 确认参数

| 用户给了什么 | 怎么跑 |
|---|---|
| 客户端-免费短剧 / `syhplay` | `--pline syhplay` |
| 其它业务线中文名或 alias | `--pline <名>`（脚本会映射常见中文） |
| 用户明确说解冻 / 跳过冻结 | 再加 `--skip-freeze`；未要求则不要加 |
| 规则表 id（数字） | **停**；说明只能按业务线触发 |
| 什么都没给 | 先问业务线；不要默认跑全部（全量很重） |

常用映射：`客户端-免费短剧` → `syhplay`。

### Step 2: 执行

客户端-免费短剧：

```bash
python -m market_job.trigger_account_classify --pline syhplay --out .artifacts/trigger_account_classify_result.json
```

跳过冻结：

```bash
python -m market_job.trigger_account_classify --pline 客户端-免费短剧 --skip-freeze --out .artifacts/trigger_account_classify_result.json
```

指定环境：

```bash
python -m market_job.trigger_account_classify --pline syhplay --base-url http://192.168.0.215:9099/market-job
```

接口与判定（脚本已封装）：

- `GET {base}/api/doJob/ACCLASSIFYMETRIC_V2/com.dz.glory.job.service.TtAccountClassifyMetricV2Service%23refreshAllAccountMetrics:{skip}!boolean,{pline}!String`（须用原语 `boolean`，`Boolean` 会反射失败且 HTTP 仍返回 OK）
- 默认 base：`http://192.168.0.215:9099/market-job`
- 成功：HTTP 200 且 body 为 `"OK"`
- XXL「执行一次」等价参数：`{"skipFreeze":false,"plineForm":"syhplay"}`

### Step 3: 汇报

```
触发账户分类：受理成功
业务线：syhplay
skipFreeze：false
结果文件：.artifacts/trigger_account_classify_result.json
说明：异步受理；实际打标看 ACCLASSIFYMETRIC_V2 / TtAccountClassifyMetricV2Service 日志；不支持按规则表 id
```

## 失败处理

| 现象 | 处理 |
|---|---|
| 用户传规则 id | 停；说明不支持，改为 `--pline` |
| 连接超时 | 停；检查 `MARKET_JOB_BASE_URL` |
| HTTP 非 200 / body 非 OK | 停；给出 status/body，不换接口重试 |
| 受理 OK 但标签未变 | 查冻结期、规则是否启用、同 creator 其它规则；不要狂触发 |

同一参数自动重试最多 **一次**。
