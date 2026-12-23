"""Submit the fixed client-paid title ROI refresh once, without retries."""
import argparse
import json
import re
from pathlib import Path
from urllib.parse import urlsplit

import requests

from .client import MarketAdminAuthError, MarketAdminClient

PATH = "cmd/doMethod/CLIENTREFRESHPREROI/com.dz.market.schedule.ClientPreRoiRefreshSchedule%23run"


def refresh(client, execute=False):
    base = urlsplit(client.base_url)
    if (not base.hostname or base.username is not None or base.query or base.fragment
            or not base.path.endswith("/market-admin/")):
        raise ValueError("invalid admin base")
    url = client.base_url + PATH
    receipt = dict(operation="client-pre-roi-refresh", scope="today-media-2-all-books",
                   method="GET", url=url, request_count=0, verification="NOT_VERIFIED",
                   reconciliation_required=False, status="dry-run")
    if not execute:
        return receipt
    try:
        client.login()
    except (MarketAdminAuthError, requests.RequestException):
        return dict(receipt, status="login-failed")
    receipt.update(request_count=1, status="submission-unknown", reconciliation_required=True)
    try:
        response = client.session.get(url, timeout=client.timeout, allow_redirects=False)
    except requests.RequestException:
        return receipt
    receipt["http_status"] = response.status_code
    # Record only a non-sensitive response category on ambiguous submissions.
    body = response.text.strip()
    if body.startswith('"'):
        try:
            decoded = json.loads(body)
            if isinstance(decoded, str):
                body = decoded.strip()
                receipt['encoding'] = 'json-string'
        except ValueError:
            pass
    match = re.fullmatch(r"OK,TraceId:([A-Za-z0-9_.:-]{1,256})", body)
    if response.status_code == 200 and match and "CLIENTREFRESHPREROI" in match[1]:
        receipt.update(status="submitted-not-verified", trace_id=match[1],
                       reconciliation_required=False)
    return receipt


def main():
    parser = argparse.ArgumentParser(allow_abbrev=False)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--dry-run", action="store_true")
    mode.add_argument("--execute", action="store_true", help="Refresh all eligible titles for today")
    parser.add_argument("--out", type=Path, required=True)
    args = parser.parse_args()
    try:
        receipt = refresh(MarketAdminClient(timeout=30), args.execute)
    except ValueError:
        receipt = dict(status="invalid-admin-config", request_count=0, verification="NOT_VERIFIED")
    args.out.write_text(json.dumps(receipt, indent=2) + "\n", encoding="utf-8")
    print(receipt["status"])
    return 0 if receipt["status"] in ("dry-run", "submitted-not-verified") else 2


if __name__ == "__main__":
    raise SystemExit(main())
