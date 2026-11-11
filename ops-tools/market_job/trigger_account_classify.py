from __future__ import annotations

import argparse
import json
import os
import sys
import time
from pathlib import Path

import requests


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


_load_dotenv(Path(__file__).resolve().parents[2] / ".env")

DEFAULT_BASE_URL = ""
REQUEST_KEY = "ACCLASSIFYMETRIC_V2"
SERVICE_METHOD = "com.dz.glory.job.service.TtAccountClassifyMetricV2Service#refreshAllAccountMetrics"

# 页面业务线名 / 常见别名 → pline_form
PLINE_ALIASES = {
    "syhplay": "syhplay",
    "客户端-免费短剧": "syhplay",
    "客户端免费短剧": "syhplay",
    "cltplay": "cltplay",
    "客户端-付费短剧": "cltplay",
    "cltmain": "cltmain",
    "客户端-付费小说": "cltmain",
    "cpsdy": "cpsdy",
    "头条端原生-付费": "cpsdy",
    "cpsdyfree": "cpsdyfree",
    "头条端原生-免费": "cpsdyfree",
    "xmtplay": "xmtplay",
    "新媒体-短剧": "xmtplay",
    "cpsvideomf": "cpsvideomf",
    "新媒体-免费短剧": "cpsvideomf",
    "cpsshort": "cpsshort",
    "新媒体-短篇": "cpsshort",
    "cpsfree": "cpsfree",
    "新媒体-免费小说": "cpsfree",
}


def normalize_pline(raw: str) -> str:
    text = (raw or "").strip()
    if not text:
        return ""
    return PLINE_ALIASES.get(text, text)


def build_url(base_url: str, skip_freeze: bool, pline_form: str) -> str:
    base = base_url.rstrip("/")
    # doJob: 方法签名是 boolean 原语，须用 false!boolean（!Boolean 会 NoSuchMethod）
    # String 空业务线用 null!String（跑全部）
    skip_arg = f"{str(skip_freeze).lower()}!boolean"
    pline_arg = "null!String" if not pline_form else f"{pline_form}!String"
    path = f"{SERVICE_METHOD}:{skip_arg},{pline_arg}".replace("#", "%23")
    return f"{base}/api/doJob/{REQUEST_KEY}/{path}"


def trigger(base_url: str, skip_freeze: bool, pline_form: str, timeout: int = 60) -> dict:
    url = build_url(base_url, skip_freeze, pline_form)
    start = time.time()
    resp = requests.get(url, timeout=timeout)
    elapsed_ms = int((time.time() - start) * 1000)
    text = (resp.text or "").strip()
    ok = resp.status_code == 200 and text.strip('"') == "OK"
    return {
        "ok": ok,
        "status_code": resp.status_code,
        "body": text,
        "url": url,
        "skip_freeze": skip_freeze,
        "pline_form": pline_form or None,
        "xxl_param_hint": {
            "skipFreeze": skip_freeze,
            "plineForm": pline_form or None,
        },
        "elapsed_ms": elapsed_ms,
        "note": "不支持按 ad_tt_auto_delivery_account_rule_new.id 触发；仅 plineForm + skipFreeze",
    }


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description="触发 market-job 账户分类指标刷新+打标（TtAccountClassifyMetricV2Schedule）"
    )
    parser.add_argument(
        "--pline",
        default="",
        help="业务线 alias 或中文名，如 syhplay / 客户端-免费短剧；空=全部业务线",
    )
    parser.add_argument(
        "--skip-freeze",
        action="store_true",
        help="跳过冻结期，强制更新标签（对应 XXL skipFreeze=true）",
    )
    parser.add_argument(
        "--base-url",
        default="",
        help="market-job base，默认读 MARKET_JOB_BASE_URL",
    )
    parser.add_argument("--timeout", type=int, default=60, help="HTTP 超时秒数")
    parser.add_argument("--out", default="", help="可选，把结果写成 JSON")
    args = parser.parse_args(argv)

    if args.pline and args.pline.isdigit():
        print(
            "错误: 不支持按 ad_tt_auto_delivery_account_rule_new 的规则 ID 触发。"
            "请传 --pline syhplay（或 客户端-免费短剧），不要传数字 id。"
        )
        return 1

    pline_form = normalize_pline(args.pline)
    base_url = (
        args.base_url.strip()
        or os.getenv("MARKET_JOB_BASE_URL", "").strip()
        or DEFAULT_BASE_URL
    )
    if not base_url.startswith(("http://", "https://")):
        parser.error("请配置 MARKET_JOB_BASE_URL 或传入 --base-url")

    print(
        f"触发账户分类: pline={pline_form or '(全部)'} skipFreeze={args.skip_freeze} base={base_url}"
    )
    try:
        result = trigger(base_url, args.skip_freeze, pline_form, timeout=args.timeout)
    except requests.RequestException as exc:
        print(f"请求失败: {exc}")
        return 1

    flag = "OK" if result["ok"] else "FAIL"
    print(f"[{flag}] status={result['status_code']} body={result['body']} ({result['elapsed_ms']}ms)")
    print(f"url={result['url']}")
    print(f"xxl参数参考: {json.dumps(result['xxl_param_hint'], ensure_ascii=False)}")
    if result["ok"]:
        print(
            "说明: doJob 异步受理成功；实际执行看 market-job ACCLASSIFYMETRIC_V2 / "
            "TtAccountClassifyMetricV2Service 日志。无法按规则表 id 单条触发。"
        )

    if args.out:
        out_path = Path(args.out)
        out_path.parent.mkdir(parents=True, exist_ok=True)
        out_path.write_text(json.dumps(result, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        print(f"结果文件: {out_path}")

    return 0 if result["ok"] else 1


if __name__ == "__main__":
    sys.exit(main())
