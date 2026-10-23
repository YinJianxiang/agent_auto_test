"""Trigger the standard Zhiqing automatic-delivery XXL job only.

Rule IDs are from ad_tt_std_auto_delivery_rule. This command never triggers
the personal auto-delivery job or reads ad_tt_auto_delivery_rule.
"""
from __future__ import annotations

import argparse
import json
import sys
import time
from pathlib import Path

import requests

from .xxl_client import STD_HANDLER, XxlJobAuthError, XxlJobClient


RULE_TABLE = "ad_tt_std_auto_delivery_rule"


def parse_ids(values: list[str]) -> list[str]:
    ids: list[str] = []
    for value in values:
        for part in value.replace("，", ",").split(","):
            item = part.strip()
            if item and not item.isdigit():
                raise ValueError(f"规则 ID 必须为数字: {item}")
            if item and item not in ids:
                ids.append(item)
    if not ids:
        raise ValueError("至少提供一个标准智擎版规则 ID")
    return ids


def build_executor_param(rule_ids: list[str]) -> str:
    return json.dumps({"ids": ",".join(rule_ids)}, ensure_ascii=False)


def trigger(rule_ids: list[str], *, dry_run: bool = False, timeout: int = 30) -> dict:
    client = XxlJobClient(timeout=timeout)
    started = time.time()
    job = client.find_job_by_handler(STD_HANDLER)
    if job.get("executorHandler") != STD_HANDLER:
        raise RuntimeError(f"XXL handler 不匹配: {job.get('executorHandler')}")
    job_id = int(job["id"])
    result = {
        "task": "标准智擎版自动投放任务",
        "rule_table": RULE_TABLE,
        "handler": STD_HANDLER,
        "rule_ids": rule_ids,
        "job_id": job_id,
        "executor_param": build_executor_param(rule_ids),
        "dry_run": dry_run,
    }
    if dry_run:
        result.update({"ok": True, "message": "仅核对任务，未触发"})
    else:
        triggered = client.trigger(job_id, executor_param=result["executor_param"])
        result.update({"ok": triggered["ok"], "status_code": triggered["status_code"], "body": triggered["body"]})
    result["elapsed_ms"] = int((time.time() - started) * 1000)
    return result


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="仅触发标准智擎版自动投放任务（ad_tt_std_auto_delivery_rule）")
    parser.add_argument("--ids", nargs="+", required=True, help="标准智擎版规则 ID，可用空格或逗号分隔")
    parser.add_argument("--dry-run", action="store_true", help="仅查找 XXL handler，不触发任务")
    parser.add_argument("--timeout", type=int, default=30)
    parser.add_argument("--out", default="", help="可选 JSON 结果路径")
    args = parser.parse_args(argv)
    try:
        result = trigger(parse_ids(args.ids), dry_run=args.dry_run, timeout=args.timeout)
    except (ValueError, XxlJobAuthError, requests.RequestException, RuntimeError) as exc:
        print(f"标准智擎版自动投放任务未触发: {exc}", file=sys.stderr)
        return 1
    print(json.dumps(result, ensure_ascii=False))
    if args.out:
        path = Path(args.out)
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(json.dumps(result, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    return 0 if result["ok"] else 1


if __name__ == "__main__":
    sys.exit(main())
