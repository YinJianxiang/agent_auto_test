from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

from .client import MarketAdminClient
from .excel import read_account_ids


def _parse_account_ids(raw: list[str]) -> list[str]:
    accounts: list[str] = []
    for item in raw:
        for part in item.replace("，", ",").split(","):
            part = part.strip()
            if part:
                accounts.append(part)
    return accounts


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="刷账户：同步 market-admin 账号信息")
    source = parser.add_mutually_exclusive_group(required=True)
    source.add_argument("--excel", default="", help="投放账户模板 xlsx 路径（读取「账户ID」列）")
    source.add_argument(
        "--accounts",
        nargs="+",
        default=None,
        help="账号 ID，空格或逗号分隔，例如 --accounts 1812 1813 或 --accounts 1812,1813",
    )
    parser.add_argument("--interval", type=float, default=0.2, help="账号之间的间隔秒数")
    parser.add_argument("--out", default="", help="可选，把结果写成 JSON")
    args = parser.parse_args(argv)

    if args.excel:
        accounts = read_account_ids(args.excel)
        if not accounts:
            print(f"Excel 中没有账号: {args.excel}")
            return 1
    else:
        accounts = _parse_account_ids(args.accounts or [])
        if not accounts:
            print("未提供有效账号 ID")
            return 1

    print(f"读取到 {len(accounts)} 个账号，开始同步...")
    client = MarketAdminClient()
    client.login()
    results = client.sync_accounts(accounts, interval_s=args.interval)

    ok_n = sum(1 for item in results if item.ok)
    fail = [item for item in results if not item.ok]
    for item in results:
        flag = "OK" if item.ok else "FAIL"
        print(f"[{flag}] {item.account} code={item.code} {item.message} ({item.elapsed_ms}ms)")
    print(f"完成: 成功 {ok_n}/{len(results)}")
    if fail:
        print("失败账号: " + ", ".join(item.account for item in fail))

    if args.out:
        out_path = Path(args.out)
        out_path.parent.mkdir(parents=True, exist_ok=True)
        out_path.write_text(
            json.dumps(
                [
                    {
                        "account": item.account,
                        "ok": item.ok,
                        "code": item.code,
                        "message": item.message,
                        "elapsed_ms": item.elapsed_ms,
                        "raw": item.raw,
                    }
                    for item in results
                ],
                ensure_ascii=False,
                indent=2,
            )
            + "\n",
            encoding="utf-8",
        )
        print(f"结果已写入 {out_path}")
    return 0 if not fail else 2


if __name__ == "__main__":
    sys.exit(main())
