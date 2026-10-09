from __future__ import annotations

import argparse
import json
import os
import sys
import time
from pathlib import Path

import requests

from .xxl_client import STD_HANDLER, XxlJobAuthError, XxlJobClient


def _load_dotenv(path: Path) -> None:
    if not path.exists():
        return
    for raw in path.read_text(encoding="utf-8").splitlines():
        line = raw.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, value = line.split("=", 1)
        key = key.strip()
        if key and key not in os.environ:
            os.environ[key] = value.strip()


_load_dotenv(Path(__file__).resolve().parents[1] / ".env")

DEFAULT_MARKET_JOB_BASE = "http://192.168.0.215:9099/market-job"
PERSONAL_REQUEST_KEY = "AUTODSNEW"
PERSONAL_SERVICE_METHOD = "com.dz.glory.job.service.TtAutoDeliveryService#deliveryStartByRule"


def _parse_ids(raw: list[str]) -> list[str]:
    ids: list[str] = []
    for item in raw:
        for part in item.replace("，", ",").split(","):
            part = part.strip()
            if not part:
                continue
            if not part.isdigit():
                raise SystemExit(f"规则 ID 必须是数字: {part}")
            if part not in ids:
                ids.append(part)
    return ids


def trigger_std_via_xxl(rule_ids: list[str], dry_run: bool = False, timeout: int = 30) -> dict:
    """标准智擎全自动：XXL ttStdAutoDeliveryStartByRule → ad_tt_std_auto_delivery_rule."""
    ids_joined = ",".join(rule_ids)
    executor_param = json.dumps({"ids": ids_joined}, ensure_ascii=False)
    client = XxlJobClient(timeout=timeout)
    start = time.time()
    job = client.find_job_by_handler(STD_HANDLER)
    job_id = int(job["id"])
    result: dict = {
        "mode": "std",
        "table": "ad_tt_std_auto_delivery_rule",
        "handler": STD_HANDLER,
        "job_id": job_id,
        "job_desc": job.get("jobDesc"),
        "ids": ids_joined,
        "executor_param": executor_param,
        "dry_run": dry_run,
        "elapsed_ms": 0,
    }
    if dry_run:
        result["ok"] = True
        result["status_code"] = 200
        result["body"] = {"dry_run": True, "resolved_job": {"id": job_id, "handler": job.get("executorHandler")}}
        result["elapsed_ms"] = int((time.time() - start) * 1000)
        return result

    trigger = client.trigger(job_id, executor_param=executor_param)
    result.update(trigger)
    result["elapsed_ms"] = int((time.time() - start) * 1000)
    return result


def trigger_personal_via_dojob(base_url: str, rule_ids: list[str], timeout: int = 60) -> dict:
    """个人自动投放（旧）：doJob deliveryStartByRule → ad_tt_auto_delivery_rule."""
    ids_joined = ",".join(rule_ids)
    base = base_url.rstrip("/")
    path = f"{PERSONAL_SERVICE_METHOD}:{ids_joined}".replace("#", "%23")
    url = f"{base}/api/doJob/{PERSONAL_REQUEST_KEY}/{path}"
    start = time.time()
    resp = requests.get(url, timeout=timeout)
    text = (resp.text or "").strip()
    ok = resp.status_code == 200 and text.strip('"') == "OK"
    return {
        "mode": "personal",
        "table": "ad_tt_auto_delivery_rule",
        "handler": "TtAutoDeliveryStartByRule / deliveryStartByRule",
        "ok": ok,
        "status_code": resp.status_code,
        "body": text,
        "url": url,
        "ids": ids_joined,
        "elapsed_ms": int((time.time() - start) * 1000),
    }


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description=(
            "触发自动投放规则。默认 std=标准智擎(ad_tt_std_auto_delivery_rule / XXL ttStdAutoDeliveryStartByRule)；"
            "personal=个人自动投放(ad_tt_auto_delivery_rule / doJob)。"
        )
    )
    parser.add_argument(
        "--ids",
        nargs="+",
        required=True,
        help="规则 ID，空格或逗号分隔。默认对应 ad_tt_std_auto_delivery_rule.id",
    )
    parser.add_argument(
        "--mode",
        choices=("std", "personal"),
        default="std",
        help="std=标准智擎表+XXL；personal=个人自动投放表+doJob。默认 std",
    )
    parser.add_argument(
        "--base-url",
        default="",
        help="仅 personal 模式：market-job base，默认 MARKET_JOB_BASE_URL 或 192.168.0.215:9099/market-job",
    )
    parser.add_argument(
        "--dry-run",
        action="store_true",
        help="仅解析 XXL 任务，不真正 trigger（仅 std 模式）",
    )
    parser.add_argument("--timeout", type=int, default=30, help="HTTP 超时秒数")
    parser.add_argument("--out", default="", help="可选，把结果写成 JSON")
    args = parser.parse_args(argv)

    rule_ids = _parse_ids(args.ids)
    if not rule_ids:
        print("未提供有效规则 ID")
        return 1

    print(f"触发自动投放: mode={args.mode} ids={','.join(rule_ids)}")
    try:
        if args.mode == "std":
            result = trigger_std_via_xxl(rule_ids, dry_run=args.dry_run, timeout=args.timeout)
        else:
            base_url = (
                args.base_url.strip()
                or os.getenv("MARKET_JOB_BASE_URL", "").strip()
                or DEFAULT_MARKET_JOB_BASE
            )
            result = trigger_personal_via_dojob(base_url, rule_ids, timeout=args.timeout)
    except (XxlJobAuthError, requests.RequestException, RuntimeError) as exc:
        print(f"请求失败: {exc}")
        return 1

    flag = "OK" if result.get("ok") else "FAIL"
    print(f"[{flag}] mode={result.get('mode')} table={result.get('table')} ({result.get('elapsed_ms')}ms)")
    if result.get("handler"):
        print(f"handler={result['handler']} job_id={result.get('job_id')} desc={result.get('job_desc')}")
    if result.get("executor_param"):
        print(f"executorParam={result['executor_param']}")
    if result.get("url"):
        print(f"url={result['url']}")
    print(f"body={json.dumps(result.get('body'), ensure_ascii=False) if not isinstance(result.get('body'), str) else result.get('body')}")
    if result.get("ok") and args.mode == "std" and not args.dry_run:
        print("说明: 已触发 XXL ttStdAutoDeliveryStartByRule；规则来自 ad_tt_std_auto_delivery_rule")
    if args.dry_run:
        print("说明: dry-run，未真正 trigger")

    if args.out:
        out_path = Path(args.out)
        out_path.parent.mkdir(parents=True, exist_ok=True)
        out_path.write_text(json.dumps(result, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        print(f"结果文件: {out_path}")

    return 0 if result.get("ok") else 1


if __name__ == "__main__":
    sys.exit(main())
