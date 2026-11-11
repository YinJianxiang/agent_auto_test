"""独立视频上传工具；不自动审核、改库或推送媒体。"""
from __future__ import annotations

import argparse
import hashlib
import json
import sys
from datetime import datetime, timezone
from pathlib import Path

from .client import MarketAdminClient


def receipt(response):
    try:
        body = response.json()
    except ValueError:
        body = {"message": "接口未返回 JSON，请核对会话及服务状态"}
    return {"http_status": response.status_code, "body": body}


def business_ok(result):
    body = result["body"]
    return isinstance(body, dict) and body.get("code") in (200, "200")


def upload(client, file_path, report, save, metadata=None):
    # 不使用 client.request 的自动重放：文件流重试可能为空，超时也可能已上传成功。
    client.login()
    with file_path.open("rb") as stream:
        response = client.session.post(
            client._url("material/material/uploadVideo"),
            files={"uploadVideoFile": (file_path.name, stream, "video/mp4")},
            data={"file_id": "0"}, timeout=300, allow_redirects=False,
        )
    result = receipt(response)
    report["steps"].append({"operation": "upload", **result})
    save()
    data = result["body"].get("data") if isinstance(result["body"], dict) else None
    if not business_ok(result) or not isinstance(data, dict) or not data:
        report["status"] = "upload-failed"
        return 2
    report["status"] = "uploaded-not-registered"
    if metadata is None:
        return 0
    form = dict(metadata)
    form.update({"id": "", "sourceType": "video", "opt": "add", "auditStatus": "0",
                 "batchFileInfo": json.dumps([data], ensure_ascii=False)})
    response = client.session.post(client._url("material/material/add"), data=form,
                                   timeout=60, allow_redirects=False)
    result = receipt(response)
    report["steps"].append({"operation": "register-and-submit", **result})
    save()
    body = result["body"]
    ids = body.get("data", {}).get("okIds") if isinstance(body, dict) and isinstance(body.get("data"), dict) else None
    report["material_ids"] = [str(x).strip() for x in (ids if isinstance(ids, list) else str(ids or "").split(",")) if str(x).strip()]
    if response.status_code != 200 or not business_ok(result) or not report["material_ids"]:
        report["status"] = "registration-failed"
        return 2
    report["status"] = "submitted-not-verified"
    return 0


def main(argv=None, client_factory=MarketAdminClient):
    parser = argparse.ArgumentParser(description="上传视频到老智投，可选登记并提交审核；不推送媒体")
    parser.add_argument("--file", required=True, type=Path, help="本地 mp4 文件")
    parser.add_argument("--metadata", type=Path, help="登记表单 JSON；省略时仅上传文件，不生成可用素材")
    parser.add_argument("--out", required=True, type=Path, help="本次 output 任务目录内的新 JSON 回执路径")
    parser.add_argument("--dry-run", action="store_true", help="仅检查本地输入，不登录、不请求服务")
    args = parser.parse_args(argv)
    if not args.file.is_file() or args.file.suffix.lower() != ".mp4" or args.file.stat().st_size == 0:
        parser.error("--file 必须是非空 mp4 文件")
    metadata = None
    if args.metadata:
        metadata = json.loads(args.metadata.read_text(encoding="utf-8-sig"))
        if not isinstance(metadata, dict) or any(not str(metadata.get(key, "")).strip() for key in ("bookId", "sponsor", "propertiesFirst", "secondLevelLabel", "suggestedChapterId")):
            parser.error("metadata 需明确 bookId/sponsor/propertiesFirst/secondLevelLabel/suggestedChapterId")
        if any(isinstance(value, (dict, list)) for value in metadata.values()):
            parser.error("metadata 字段值必须是表单标量")
    if args.out.exists():
        parser.error("回执已存在，请为新一次调用选择新路径")
    digest = hashlib.sha256()
    with args.file.open("rb") as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(chunk)
    report = {"started_at": datetime.now(timezone.utc).isoformat(), "status": "planned",
              "file": str(args.file.resolve()), "sha256": digest.hexdigest(),
              "size": args.file.stat().st_size, "metadata": metadata, "steps": []}
    args.out.parent.mkdir(parents=True, exist_ok=True)
    # 先独占创建，避免误覆盖历史回执。
    with args.out.open("x", encoding="utf-8") as stream:
        json.dump(report, stream, ensure_ascii=False, indent=2)

    def save():
        args.out.write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

    code = 0
    try:
        if args.dry_run:
            report["status"] = "dry-run"
        else:
            client = client_factory()
            report["target"] = client.base_url
            report["status"] = "in-progress"
            save()
            code = upload(client, args.file, report, save, metadata)
    except Exception as error:
        # 不记录可能包含认证信息的异常正文；远端结果不确定时不自动重试。
        report.update(status="interrupted-result-unknown", error_type=type(error).__name__)
        code = 2
    finally:
        report["finished_at"] = datetime.now(timezone.utc).isoformat()
        save()
    print(f"{report['status']}: {args.out}")
    return code


if __name__ == "__main__":
    sys.exit(main())
