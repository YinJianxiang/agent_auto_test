from __future__ import annotations

"""
生成 syhplay 账户分类造数 SQL：复制真实行，只改 account / 造数标记 / 指标。

硬性约束：
- 只生成 / 清理 ad_advertiser_hm_project_day
- 禁止改 ad_tt_auto_delivery_account.classify_labels
- 禁止手写账户表 cost_* / all_roi_*；打标请触发账户分类 Job
- 禁止改 freeze_expire_time，除非用户明确要求解冻

仅保留为历史 SQL 生成参考，不连接数据库。新造数须走项目数据工具及授权检查，不直接执行生成的 SQL。
规则见：仓库根目录 docs/business-knowledge/account-classification/账户分类-客户端免费短剧-知识整理.md §6
"""

import argparse
from dataclasses import dataclass
from datetime import date, timedelta
from typing import Iterable


COPY_COLUMNS = [
    "cdate",
    "pline_form",
    "agent_user_id",
    "agent_user_name",
    "team",
    "agent_id",
    "agent_type",
    "agent_name",
    "service_provider_id",
    "service_provider_name",
    "media",
    "media_free",
    "book_id",
    "os_type",
    "channel_code",
    "app_name",
    "dept_name",
    "cj_path",
    "account",
    "account_name",
    "main_body",
    "steward_account",
    "project_id",
    "project_name",
    "project_status",
    "project_create_time",
    "conversion_type",
    "deep_conversion_type",
    "bid_amount",
    "deep_conversion_bid",
    "delivery_mode",
    "show_num",
    "click_num",
    "active_num",
    "active_1d_num",
    "retention_1d_num",
    "active_7d_num",
    "retention_7d_num",
    "consume",
    "real_consume",
    "uv_hour",
    "r_uv_hour",
    "a_uv_hour",
    "n_uv_hour",
    "n_uv_hour_before_1",
    "stay_uv_b_1",
    "stay_uv_a_1_total_hour",
    "stay_uv_a_1_hour",
    "stay_uv_b_1_before_1",
    "stay_uv_a_1_total_hour_before_1",
    "stay_uv_b_7",
    "stay_uv_a_7_total_hour",
    "stay_uv_a_7_hour",
    "stay_uv_h1",
    "stay_uv_h3",
    "stay_uv_h3_before_1",
    "stay_uv_h6",
    "play_time_h1",
    "play_time_h3",
    "play_time_h3_before_1",
    "play_time_h6",
    "withdraw_uv_h1",
    "withdraw_uv_h3",
    "withdraw_uv_h3_before_1",
    "withdraw_uv_h6",
    "n_predict_income",
    "n_cz_money",
    "put_mode",
    "play_time_day",
    "retention_d1_uv",
    "retention_d3_uv",
    "retention_d4_uv",
    "retention_d5_uv",
    "retention_d6_uv",
    "retention_d7_uv",
    "customer_id",
    "play_time_day_rh3",
    "stay_uv_h3_rh3",
    "n_uv_hour_rh3",
    "stay_uv_h6_rh6",
    "n_uv_hour_rh6",
    "stay_uv_h1_rh1",
    "n_uv_hour_rh1",
    "release_ver",
    "ad_type",
    "landing_type",
    "marketing_goal",
    "aweme_id",
    "original_aweme_name",
    "product_id",
    "product_platform_id",
    "package_name",
    "deep_bid_type",
    "native_type",
    "user_delivery_tier",
]


@dataclass(frozen=True)
class MetricOverride:
    consume: float
    n_cz_money: float
    n_uv_hour: int
    retention_d1_uv: int
    click_num: int
    show_num: int
    n_predict_income: float = 0.0
    uv_hour: int | None = None
    r_uv_hour: int = 0

    def resolved_uv_hour(self) -> int:
        return self.n_uv_hour if self.uv_hour is None else self.uv_hour


def recent_dates(days: int = 7, as_of: date | None = None) -> list[str]:
    """T+1 窗口：D0=昨天，往前 days 天。"""
    end = (as_of or date.today()) - timedelta(days=1)
    return [(end - timedelta(days=i)).isoformat() for i in range(days - 1, -1, -1)]


def sql_quote(value: str) -> str:
    return "'" + value.replace("\\", "\\\\").replace("'", "''") + "'"


def pick_template_sql(pline_form: str = "syhplay") -> str:
    return f"""SELECT id, account, project_id, channel_code, cdate, consume, n_uv_hour, click_num, show_num
FROM market.ad_advertiser_hm_project_day
WHERE pline_form = {sql_quote(pline_form)}
  AND consume > 0
  AND n_uv_hour > 0
  AND click_num > 0
  AND show_num > 0
  AND project_id NOT LIKE 'SEED%'
ORDER BY utime DESC
LIMIT 1;"""


def build_insert_select_sql(
    *,
    template_id: int,
    cdate: str,
    account: str,
    account_name: str,
    seed_project_id: str,
    seed_channel: str,
    seed_project_name: str,
    metrics: MetricOverride,
) -> str:
    cols = ",\n  ".join(COPY_COLUMNS)
    uv = metrics.resolved_uv_hour()
    select_exprs = {
        "cdate": sql_quote(cdate),
        "channel_code": sql_quote(seed_channel),
        "account": sql_quote(account),
        "account_name": sql_quote(account_name),
        "project_id": sql_quote(seed_project_id),
        "project_name": sql_quote(seed_project_name),
        "show_num": str(int(metrics.show_num)),
        "click_num": str(int(metrics.click_num)),
        "consume": str(metrics.consume),
        "real_consume": str(metrics.consume),
        "uv_hour": str(int(uv)),
        "r_uv_hour": str(int(metrics.r_uv_hour)),
        "n_uv_hour": str(int(metrics.n_uv_hour)),
        "n_predict_income": str(metrics.n_predict_income),
        "n_cz_money": str(metrics.n_cz_money),
        "retention_d1_uv": str(int(metrics.retention_d1_uv)),
    }
    select_list = []
    for col in COPY_COLUMNS:
        if col in select_exprs:
            select_list.append(f"{select_exprs[col]} AS {col}")
        else:
            select_list.append(f"t.{col}")
    select_sql = ",\n  ".join(select_list)
    return f"""INSERT INTO market.ad_advertiser_hm_project_day (
  {cols}
)
SELECT
  {select_sql}
FROM market.ad_advertiser_hm_project_day t
WHERE t.id = {int(template_id)};"""


def build_window_inserts(
    *,
    template_id: int,
    account: str,
    account_name: str,
    seed_project_id: str,
    seed_channel: str,
    seed_project_name: str,
    metrics: MetricOverride,
    dates: Iterable[str],
) -> list[str]:
    return [
        build_insert_select_sql(
            template_id=template_id,
            cdate=cdate,
            account=account,
            account_name=account_name,
            seed_project_id=seed_project_id,
            seed_channel=seed_channel,
            seed_project_name=seed_project_name,
            metrics=metrics,
        )
        for cdate in dates
    ]


def build_cleanup_sql(seed_project_id: str, account: str | None = None) -> str:
    where = [f"project_id = {sql_quote(seed_project_id)}"]
    if account:
        where.append(f"account = {sql_quote(account)}")
    return "DELETE FROM market.ad_advertiser_hm_project_day\nWHERE " + "\n  AND ".join(where) + ";"


# 规则1 对照常用指标（每天均匀）——符合 / 不符合
RULE1_HIT = MetricOverride(
    consume=10,
    n_cz_money=25,
    n_uv_hour=5,
    retention_d1_uv=25,
    click_num=50,
    show_num=10,
)
RULE1_MISS = MetricOverride(
    consume=10,
    n_cz_money=5,  # ROI/ARPU 故意偏低
    n_uv_hour=5,
    retention_d1_uv=25,
    click_num=50,
    show_num=10,
)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="生成 project_day 造数 SQL（copy 真实行）")
    sub = parser.add_subparsers(dest="cmd", required=True)

    p_tpl = sub.add_parser("template", help="打印选模板 SQL")
    p_tpl.add_argument("--pline", default="syhplay")

    p_seed = sub.add_parser("seed", help="打印近 N 日 INSERT…SELECT")
    p_seed.add_argument("--template-id", type=int, required=True)
    p_seed.add_argument("--account", required=True)
    p_seed.add_argument("--account-name", required=True)
    p_seed.add_argument("--seed-project-id", required=True, help="如 SEEDHIT1825，勿用真实 project_id")
    p_seed.add_argument("--seed-channel", default="")
    p_seed.add_argument("--seed-project-name", default="造数-账户分类")
    p_seed.add_argument("--days", type=int, default=7)
    p_seed.add_argument("--preset", choices=["rule1-hit", "rule1-miss", "custom"], default="custom")
    p_seed.add_argument("--consume", type=float, default=10)
    p_seed.add_argument("--n-cz-money", type=float, default=25)
    p_seed.add_argument("--n-uv-hour", type=int, default=5)
    p_seed.add_argument("--retention-d1-uv", type=int, default=25)
    p_seed.add_argument("--click-num", type=int, default=50)
    p_seed.add_argument("--show-num", type=int, default=10)

    p_clean = sub.add_parser("cleanup", help="打印清理 SQL")
    p_clean.add_argument("--seed-project-id", required=True)
    p_clean.add_argument("--account", default="")

    args = parser.parse_args(argv)

    if args.cmd == "template":
        print(pick_template_sql(args.pline))
        return 0

    if args.cmd == "cleanup":
        print(build_cleanup_sql(args.seed_project_id, args.account or None))
        return 0

    if args.preset == "rule1-hit":
        metrics = RULE1_HIT
    elif args.preset == "rule1-miss":
        metrics = RULE1_MISS
    else:
        metrics = MetricOverride(
            consume=args.consume,
            n_cz_money=args.n_cz_money,
            n_uv_hour=args.n_uv_hour,
            retention_d1_uv=args.retention_d1_uv,
            click_num=args.click_num,
            show_num=args.show_num,
        )

    seed_channel = args.seed_channel or args.seed_project_id
    dates = recent_dates(args.days)
    stmts = build_window_inserts(
        template_id=args.template_id,
        account=args.account,
        account_name=args.account_name,
        seed_project_id=args.seed_project_id,
        seed_channel=seed_channel,
        seed_project_name=args.seed_project_name,
        metrics=metrics,
        dates=dates,
    )
    print(f"-- window dates: {', '.join(dates)}")
    print(f"-- cleanup later: project_id={args.seed_project_id}")
    print("-- DO NOT update classify_labels; run account classify Job after seed")
    print("-- DO NOT clear freeze_expire_time unless the user asked to unfreeze")
    for sql in stmts:
        print(sql)
        print()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
