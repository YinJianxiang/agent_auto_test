---
name: sync-accounts
description: >-
  Syncs (refreshes) channel account info via market-admin syncAccountInfo.
  Use when the user asks to 刷账户, 同步账户, 刷新账户, 同步账号, sync accounts,
  or calls channel/channelAccount/syncAccountInfo.
---

# 刷账户

调用测试环境 `market-admin` 的账号同步接口，把投放账户信息刷到最新。

**不要现场拼 HTTP。** 始终执行仓库脚本 `python -m market_admin.sync_accounts`。凭证只从仓库根目录 `.env` 读取，禁止写入对话、Skill 或结果文件。

## 前置

- 工作目录：仓库根目录 `agent-auto-test`
- `.env` 已配置：`MARKET_ADMIN_LOGIN_USER`、`MARKET_ADMIN_LOGIN_PASSWORD`（可选 `MARKET_ADMIN_BASE_URL`、`MARKET_ADMIN_LOGIN_CODE`）
- 依赖：`pip install -r requirements.txt`

缺登录配置时先停，提示补 `.env`，不要向用户追问明文密码。

## 工作流

```
Task Progress:
- [ ] Step 1: 确认账号来源（Excel 或账号 ID）
- [ ] Step 2: 执行 sync_accounts
- [ ] Step 3: 汇报成功/失败
```

### Step 1: 确认来源

| 用户给了什么 | 怎么跑 |
|---|---|
| 投放账户 xlsx | `--excel <path>`，读取表头「账户ID」列 |
| 一个或多个账号 ID | `--accounts <id...>` |
| 都没给 | 先问要刷哪些账号或 Excel 路径，不要扫全库 |

账号 ID 只接受数字；Excel 里非数字、空行、重复行脚本会跳过。

### Step 2: 执行

Excel：

```bash
python -m market_admin.sync_accounts --excel <xlsx> --interval 0.2 --out .artifacts/sync_accounts_result.json
```

账号 ID（空格或逗号均可）：

```bash
python -m market_admin.sync_accounts --accounts 1812424545516672 1812424546766860 --interval 0.2 --out .artifacts/sync_accounts_result.json
python -m market_admin.sync_accounts --accounts 1812424545516672,1812424546766860 --out .artifacts/sync_accounts_result.json
```

默认间隔 `0.2` 秒。用户要求更快/更慢时才改 `--interval`。大量账号不要改成 0。

接口与判定（脚本已封装，仅作排障）：

- `GET {MARKET_ADMIN_BASE_URL}/channel/channelAccount/syncAccountInfo/{account}`
- 默认 base：`http://192.168.0.215:12121/market-admin`
- 成功：HTTP 200 且 `code` 为 `200` 或 `0`

### Step 3: 汇报

按脚本 stdout 和 `--out` JSON 汇总，格式：

```
刷账户完成：成功 X/Y
失败账号：id1 (code=... message=...), ...
结果文件：.artifacts/sync_accounts_result.json
```

全部成功则省略失败行。不要把登录 Cookie、密码或完整 raw 响应贴进回复；用户明确要求再给失败账号的 `message`。

## 失败处理

| 现象 | 处理 |
|---|---|
| `缺少登录账号` / `登录失败` | 停；说明检查 `.env` 的 USER/PASSWORD |
| `接口仍返回未登录` | 停；会话或验证码有问题，不要循环重试登录 |
| 部分账号 FAIL | 列出失败账号；不要对成功账号重刷，除非用户要求 |
| Excel 找不到「账户ID」 | 停；说明模板表头不对 |
| 连接超时 / 环境不可达 | 停；说明当前连的是测试环境地址 |

同一批失败账号最多自动重跑 **一次**；仍失败则交出列表，等用户指示。
