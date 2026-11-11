"""Trigger the separate personal auto-delivery doJob endpoint only."""
from __future__ import annotations

import argparse
import json
import os
import sys
from pathlib import Path

import requests

from .trigger_standard_zhiqing_auto_delivery import parse_ids


def trigger(rule_ids: list[str], base_url: str, timeout: int = 60) -> dict:
    joined = ",".join(rule_ids)
    service = "com.dz.glory.job.service.TtAutoDeliveryService%23deliveryStartByRule"
    url = f"{base_url.rstrip('/')}/api/doJob/AUTODSNEW/{service}:{joined}"
    response = requests.get(url, timeout=timeout)
    body = (response.text or "").strip()
    return {
        "task": "个人版自动投放任务",
        "rule_table": "ad_tt_auto_delivery_rule",
        "rule_ids": rule_ids,
        "ok": response.status_code == 200 and body.strip('"') == "OK",
        "status_code": response.status_code,
        "body": body,
    }


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="仅触发个人版自动投放任务（ad_tt_auto_delivery_rule）")
    parser.add_argument("--ids", nargs="+", required=True, help="个人版规则 ID")
    parser.add_argument("--base-url", default=os.getenv("MARKET_JOB_BASE_URL", ""))
    parser.add_argument("--timeout", type=int, default=60)
    parser.add_argument("--out", default="")
    args = parser.parse_args(argv)
    if not args.base_url.startswith(("http://", "https://")):
        parser.error("请配置 MARKET_JOB_BASE_URL 或传入 --base-url")
    try:
        result = trigger(parse_ids(args.ids), args.base_url, args.timeout)
    except (ValueError, requests.RequestException) as exc:
        print(f"个人版自动投放任务未触发: {exc}", file=sys.stderr)
        return 1
    print(json.dumps(result, ensure_ascii=False))
    if args.out:
        path = Path(args.out)
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(json.dumps(result, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    return 0 if result["ok"] else 1


if __name__ == "__main__":
    sys.exit(main())
