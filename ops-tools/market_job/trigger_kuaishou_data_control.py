"""Submit explicitly selected Kuaishou control rules through XXL-JOB."""

from __future__ import annotations

import argparse
import json
import sys
from datetime import datetime, timezone
from pathlib import Path

from .trigger_bytedance_data_control import parse_ids
from .xxl_client import XxlJobClient


JOB_ID = 1350
HANDLER = "DataControlKsSchedule"


def now() -> str:
    return datetime.now(timezone.utc).isoformat()


def submit(rule_ids: list[str], output: Path, *, dry_run: bool, timeout: int) -> dict:
    ids = parse_ids(rule_ids)
    param = ",".join(ids)
    report = {
        "operation": "trigger_kuaishou_data_control",
        "job_id": JOB_ID,
        "handler": HANDLER,
        "rule_ids": ids,
        "executor_param": param,
        "started_at": now(),
        "status": "dry-run" if dry_run else "checking-job",
        "ok": dry_run,
        "verification": "NOT_VERIFIED",
    }
    output.parent.mkdir(parents=True, exist_ok=True)
    with output.open("x", encoding="utf-8") as stream:
        json.dump(report, stream, ensure_ascii=False, indent=2)

    def save() -> None:
        output.write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

    try:
        if not dry_run:
            client = XxlJobClient(timeout=timeout)
            job = client.find_job_by_handler(HANDLER)
            if job.get("executorHandler") != HANDLER or str(job.get("id")) != str(JOB_ID):
                raise ValueError("XXL_JOB_ID_OR_HANDLER_MISMATCH")

            report["status"] = "dispatching"
            save()
            result = client.trigger(JOB_ID, executor_param=param)
            accepted = (result["status_code"] == 200
                        and isinstance(result["body"], dict)
                        and str(result["body"].get("code")) == "200")
            report.update(
                status="submitted-not-verified" if accepted else "submission-unknown",
                ok=accepted,
                http_status=result["status_code"],
            )
    except (Exception, KeyboardInterrupt) as exc:
        report["status"] = ("submission-unknown" if report["status"] == "dispatching"
                            else "preflight-failed")
        report["error_type"] = type(exc).__name__
        if isinstance(exc, KeyboardInterrupt):
            raise
    finally:
        report["finished_at"] = now()
        save()
    return report


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--rule-id", required=True, action="append", help="规则 ID，支持重复传入或逗号分隔")
    parser.add_argument("--out", required=True, type=Path, help="本次触发回执路径")
    parser.add_argument("--dry-run", action="store_true")
    parser.add_argument("--timeout", type=int, default=30)
    args = parser.parse_args(argv)
    if not 1 <= args.timeout <= 3600:
        parser.error("--timeout 必须在 1 到 3600 秒之间")
    try:
        report = submit(args.rule_id, args.out, dry_run=args.dry_run, timeout=args.timeout)
    except (ValueError, OSError) as exc:
        print(str(exc), file=sys.stderr)
        return 2
    print(json.dumps(report, ensure_ascii=False))
    return 0 if report["ok"] else 1


if __name__ == "__main__":
    raise SystemExit(main())
