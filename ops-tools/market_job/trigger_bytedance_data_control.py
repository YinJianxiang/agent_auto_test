"""Submit scoped ByteDance DataControl rules once; never infer job completion."""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import sys
import time
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import urlsplit, urlunsplit

import requests


SERVICE = "com.dz.glory.job.schedule.DataControlSchedule%23process0"
RULE_TABLE = "ad_data_control_rule"


def load_env() -> None:
    file = Path(__file__).resolve().parents[2] / ".env"
    if file.exists():
        for line in file.read_text(encoding="utf-8-sig").splitlines():
            match = re.match(r"^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$", line)
            if match and match[1] not in os.environ:
                os.environ[match[1]] = match[2].strip("\"'")


def parse_ids(values: list[str]) -> list[str]:
    result: list[str] = []
    for value in values:
        for part in value.replace("，", ",").split(","):
            part = part.strip()
            if not re.fullmatch(r"[0-9]+", part) or not 0 < int(part) <= 2147483647:
                raise ValueError("规则ID须为1至2147483647的整数，不允许空值或全量参数")
            item = str(int(part))
            if item not in result:
                result.append(item)
    if not result:
        raise ValueError("至少指定一个字节管控规则ID")
    return result


def build_url(base_url: str, rule_ids: list[str]) -> str:
    parsed = urlsplit(base_url)
    # The origin or service root is accepted; credentials/query/fragment are not.
    if (parsed.scheme not in ("http", "https") or not parsed.hostname
            or parsed.username is not None or parsed.password is not None
            or parsed.query or parsed.fragment or re.search(r"\s", base_url)
            or parsed.path.rstrip("/") not in ("", "/market-job")):
        raise ValueError("--base-url/ MARKET_JOB_BASE_URL须为当前测试环境域名或/market-job服务根地址")
    _ = parsed.port  # Validate malformed ports before any request.
    ids = parse_ids(rule_ids)
    # Commas delimit reflection arguments in doJob; underscores keep ONE String argument.
    route = f"/market-job/api/doJob/DATACONTROL/{SERVICE}:{'_'.join(ids)}"
    return urlunsplit((parsed.scheme, parsed.netloc, route, "", ""))


def now() -> str:
    return datetime.now(timezone.utc).isoformat()


def submit(rule_ids: list[str], base_url: str, out: Path, *, dry_run: bool = False,
           timeout: int = 60) -> dict:
    ids = parse_ids(rule_ids)
    if not isinstance(timeout, int) or isinstance(timeout, bool) or not 1 <= timeout <= 3600:
        raise ValueError("timeout须为1至3600秒")
    url = build_url(base_url, ids)
    report = {
        "operation": "trigger_bytedance_data_control", "task": "字节广告管控",
        "rule_table": RULE_TABLE, "handler": "DataControlSchedule", "rule_ids": ids,
        "method": "GET", "url": url, "dry_run": dry_run, "timeout_seconds": timeout,
        "started_at": now(), "status": "dry-run" if dry_run else "dispatching",
        "request_count": 0, "ok": dry_run, "verification": "NOT_VERIFIED",
        "reconciliation_required": not dry_run,
        "message": "仅检查本地参数，未请求服务" if dry_run else "请求前留痕；中断后先核对远端，不自动重试",
    }
    out.parent.mkdir(parents=True, exist_ok=True)
    # Reserve before dispatch so an existing receipt can never cause a second submission.
    with out.open("x", encoding="utf-8") as stream:
        json.dump(report, stream, ensure_ascii=False, indent=2)

    def save() -> None:
        out.write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

    start = time.monotonic()
    try:
        if not dry_run:
            report["request_count"] = 1
            save()
            # No shared client's authentication replay, automatic retries, or redirects.
            response = requests.get(url, timeout=timeout, allow_redirects=False)
            body = response.text.strip()
            acknowledged = response.status_code == 200 and body in ("OK", '"OK"')
            report.update({
                "status": "submitted-not-verified" if acknowledged else "submission-unknown",
                "ok": acknowledged, "http_status": response.status_code,
                "response": "OK" if acknowledged else "unexpected-response",
                "response_sha256": hashlib.sha256(response.content).hexdigest(),
                "reconciliation_required": not acknowledged,
                "message": "异步触发请求已返回OK；需核对最终管控记录" if acknowledged
                else "响应未确认受理；先核对远端及最终记录，不自动重试",
            })
    except requests.RequestException as exc:
        report.update({"status": "submission-unknown", "ok": False,
                       "error_type": type(exc).__name__, "reconciliation_required": True,
                       "message": "请求异常，远端结果未知；先核对现场，不自动重试"})
    except KeyboardInterrupt:
        report.update({"status": "submission-unknown", "ok": False,
                       "error_type": "KeyboardInterrupt", "reconciliation_required": True})
        raise
    finally:
        report.update({"finished_at": now(), "elapsed_ms": int((time.monotonic() - start) * 1000)})
        save()
    return report


def main(argv: list[str] | None = None) -> int:
    load_env()
    parser = argparse.ArgumentParser(description="仅触发指定字节DataControl规则，不触发全量或自动投放任务")
    parser.add_argument("--ids", nargs="+", required=True, help="ad_data_control_rule ID，空格或逗号分隔")
    parser.add_argument("--base-url", default=os.getenv("MARKET_JOB_BASE_URL", ""),
                        help="当前测试环境域名或/market-job根地址；优先于MARKET_JOB_BASE_URL")
    parser.add_argument("--out", required=True, type=Path, help="本轮新JSON回执路径，不可覆盖")
    parser.add_argument("--dry-run", action="store_true", help="仅本地参数校验，不发网络请求")
    parser.add_argument("--timeout", type=int, default=60)
    args = parser.parse_args(argv)
    try:
        result = submit(args.ids, args.base_url, args.out, dry_run=args.dry_run, timeout=args.timeout)
    except (ValueError, OSError) as exc:
        # Do not print transport exception strings, credentials, or server response bodies.
        print(json.dumps({"status": "input-or-receipt-error", "error_type": type(exc).__name__,
                          "message": str(exc) if isinstance(exc, ValueError) else "无法新建回执；请检查路径且不要覆盖历史回执"},
                         ensure_ascii=False), file=sys.stderr)
        return 2
    print(json.dumps(result, ensure_ascii=False))
    return 0 if result["ok"] else 2


if __name__ == "__main__":
    sys.exit(main())
