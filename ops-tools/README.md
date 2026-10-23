# 独立业务工具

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
| `market_admin.seed_project_day` | 生成账户分类测试数据 SQL | 默认只输出 SQL，不自动执行 |
| `market_job.trigger_account_classify` | 触发账户分类指标刷新任务 | market-job 账户分类 Job |
| `market_job.trigger_standard_zhiqing_auto_delivery` | **标准智擎版自动投放任务** | XXL handler `ttStdAutoDeliveryStartByRule`，规则表 `ad_tt_std_auto_delivery_rule` |
| `market_job.trigger_personal_auto_delivery` | 个人版自动投放任务 | market-job `deliveryStartByRule`，规则表 `ad_tt_auto_delivery_rule` |

**“触发自动投放任务”在本仓库默认指“标准智擎版自动投放任务”。** 必须使用 `trigger_standard_zhiqing_auto_delivery` 和标准规则表 ID；个人版需要显式调用 `trigger_personal_auto_delivery`。两种规则 ID 不能混用。标准智擎版命令支持 `--dry-run`，它只核对 XXL handler，不发起任务；不带该参数会真实触发。

`market_admin/client.py`、`market_admin/excel.py` 和 `market_job/xxl_client.py` 是配套客户端/解析模块，不单独作为命令运行。账户同步保留这一套 Python 实现；旧的重复 JS 同步工具已删除。

工具单测：在 `ops-tools/` 目录执行 `python -m unittest discover -s tests -p 'test_*.py'`。测试只使用模拟 XXL 客户端，不触发任务。
