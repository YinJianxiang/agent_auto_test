"""Independent Bilibili -> local video -> existing upload tool pipeline.

No framework actions, approval bypass, database writes or media push.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import math
import shutil
from datetime import datetime, timezone
from pathlib import Path

from .bilibili import BilibiliSource
from .upload_material import main as upload_main


def now():
    return datetime.now(timezone.utc).isoformat()


def parse_resolutions(value):
    try:
        result = {tuple(int(n) for n in item.lower().split("x")) for item in value.split(",")}
        if not result or any(len(pair) != 2 or min(pair) <= 0 for pair in result):
            raise ValueError()
        return result
    except ValueError:
        raise argparse.ArgumentTypeError("分辨率格式应为 720x1280,1280x720")


def main(argv=None, source_factory=BilibiliSource, uploader=upload_main):
    parser = argparse.ArgumentParser(description="B站视频搜索、下载校验及上传；不自动过审或推送")
    parser.add_argument("--keyword", action="append", required=True, help="搜索词，可重复；仅使用有权使用的内容")
    parser.add_argument("--count", type=int, default=1)
    parser.add_argument("--min-duration", type=float, default=30)
    parser.add_argument("--max-duration", type=float, default=300)
    parser.add_argument("--resolution", type=parse_resolutions, default="720x1280,1280x720")
    parser.add_argument("--min-bitrate", type=int, default=516, help="实际视频码率下限 kbps，0不限")
    parser.add_argument("--max-bitrate", type=int, default=0, help="实际视频码率上限 kbps，0不限")
    parser.add_argument("--max-mb", type=int, default=500)
    parser.add_argument("--max-candidates", type=int, default=50, help="候选处理预算，不是无限补抓")
    parser.add_argument("--metadata", type=Path, help="现有上传工具的登记表单；省略时只上传不登记")
    parser.add_argument("--out", required=True, type=Path, help="output任务目录中的新JSON回执")
    parser.add_argument("--download-only", action="store_true", help="仅拉取本地视频，不登录业务系统")
    parser.add_argument("--dry-run", action="store_true", help="仅检查本地参数，不请求B站或业务系统")
    parser.add_argument("--ffmpeg", default="ffmpeg")
    parser.add_argument("--ffprobe", default="ffprobe")
    args = parser.parse_args(argv)
    if not 1 <= args.count <= args.max_candidates <= 500:
        parser.error("需满足 1 <= count <= max-candidates <= 500")
    if not (math.isfinite(args.min_duration) and math.isfinite(args.max_duration)
            and 0 < args.min_duration <= args.max_duration):
        parser.error("时长范围无效")
    if (args.min_bitrate < 0 or args.max_bitrate < 0 or args.max_mb <= 0
            or (args.max_bitrate and args.max_bitrate < args.min_bitrate)):
        parser.error("码率或文件大小范围无效")
    keywords = list(dict.fromkeys(k.strip() for k in args.keyword if k.strip()))
    if not keywords:
        parser.error("搜索词不能为空")
    if args.download_only and args.metadata:
        parser.error("download-only 不接受登记表单")
    if args.metadata:
        try:
            metadata = json.loads(args.metadata.read_text(encoding="utf-8-sig"))
            keys = ("bookId", "sponsor", "propertiesFirst", "secondLevelLabel", "suggestedChapterId")
            if (not isinstance(metadata, dict)
                    or any(not str(metadata.get(k, "")).strip() for k in keys)
                    or any(isinstance(v, (dict, list)) for v in metadata.values())):
                raise ValueError("invalid metadata")
        except (OSError, ValueError):
            parser.error("metadata 必须是有效登记表单，含全部必填标量字段")
    if args.out.suffix.lower() != ".json":
        parser.error("out 必须是 JSON 路径")
    work = args.out.parent / (args.out.stem + "-files")
    if args.out.exists() or work.exists():
        parser.error("回执或配套文件目录已存在，请使用新的 out")
    if not args.dry_run:
        if not shutil.which(args.ffmpeg) or not shutil.which(args.ffprobe):
            parser.error("真实拉取需安装 ffmpeg 和 ffprobe，或通过参数指定可执行文件")
    report = {"started_at": now(), "status": "planned", "source": "bilibili",
              "keywords": keywords, "requested": args.count, "completed": 0,
              "download_only": args.download_only, "items": [],
              "limits": {"min_duration": args.min_duration, "max_duration": args.max_duration,
                         "resolutions": sorted(args.resolution), "min_bitrate": args.min_bitrate,
                         "max_bitrate": args.max_bitrate, "max_mb": args.max_mb,
                         "max_candidates": args.max_candidates}}
    args.out.parent.mkdir(parents=True, exist_ok=True)
    with args.out.open("x", encoding="utf-8") as stream:
        json.dump(report, stream, ensure_ascii=False, indent=2)

    def save():
        args.out.write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

    code = 0
    try:
        if args.dry_run:
            report["status"] = "dry-run"
        else:
            work.mkdir(exist_ok=False)
            report["status"] = "in-progress"
            save()
            source = source_factory()
            for index, candidate in enumerate(source.candidates(
                    keywords, args.min_duration, args.max_duration, args.max_candidates), 1):
                if index > args.max_candidates:
                    break
                # Use local sequence numbers, never remote titles as file paths.
                video = work / f"{index:04d}.mp4"
                item = {"bvid": candidate["bvid"], "title": candidate.get("title", ""),
                        "source_url": f"https://www.bilibili.com/video/{candidate['bvid']}",
                        "file": str(video.resolve()), "status": "downloading"}
                report["items"].append(item)
                save()
                try:
                    if (candidate.get("width") and candidate.get("height")
                            and (candidate["width"], candidate["height"]) not in args.resolution):
                        item["status"] = "skipped-resolution"
                        save()
                        continue
                    info = source.download(candidate, video, args.ffmpeg, args.ffprobe,
                                           args.resolution, args.min_bitrate, args.max_bitrate,
                                           args.max_mb * 1024 * 1024)
                    item["probe"] = info
                    if not args.min_duration <= info["duration"] <= args.max_duration:
                        raise ValueError("downloaded duration out of range")
                    digest = hashlib.sha256()
                    with video.open("rb") as stream:
                        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
                            digest.update(chunk)
                    item["sha256"] = digest.hexdigest()
                    item["status"] = "downloaded"
                except Exception as error:
                    item.update(status="download-failed", error_type=type(error).__name__)
                    save()
                    continue
                save()
                if not args.download_only:
                    receipt_path = work / f"{index:04d}-upload.json"
                    item["upload_receipt"] = str(receipt_path.resolve())
                    # Persist uncertain state BEFORE any business write. Never replay automatically.
                    item["status"] = "upload-result-unknown"
                    save()
                    command = ["--file", str(video), "--out", str(receipt_path)]
                    if args.metadata:
                        command += ["--metadata", str(args.metadata)]
                    upload_code = uploader(command)
                    receipt = json.loads(receipt_path.read_text(encoding="utf-8"))
                    item["status"] = receipt["status"]
                    item["material_ids"] = receipt.get("material_ids", [])
                    if upload_code:
                        # Only explicit duplicate rejection is safe to replace with a new candidate.
                        steps = receipt.get("steps", [])
                        duplicate = (receipt["status"] == "upload-failed" and any(
                            "视频已存在" in str(s.get("body", {}).get("message", ""))
                            for s in steps if isinstance(s.get("body"), dict)))
                        save()
                        if duplicate:
                            continue
                        report["status"] = "stopped-upload-failure"
                        code = 2
                        break
                report["completed"] += 1
                save()
                if report["completed"] >= args.count:
                    break
            if report["status"] == "in-progress":
                report["status"] = "completed-not-verified" if report["completed"] == args.count else "partial"
                code = 0 if report["completed"] == args.count else 2
    except (Exception, KeyboardInterrupt) as error:
        report.update(status="interrupted-result-unknown", error_type=type(error).__name__)
        code = 2
    finally:
        report["finished_at"] = now()
        save()
    print(f"{report['status']}: {args.out}")
    return code


if __name__ == "__main__":
    raise SystemExit(main())
