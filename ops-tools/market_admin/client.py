from __future__ import annotations

import os
import time
from dataclasses import dataclass
from pathlib import Path
from typing import Any
from urllib.parse import urljoin

import requests


def _load_dotenv(path: Path) -> None:
    if not path.exists():
        return
    for raw in path.read_text(encoding="utf-8-sig").splitlines():
        line = raw.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, value = line.split("=", 1)
        key = key.strip()
        if key and key not in os.environ:
            os.environ[key] = value.strip()


_load_dotenv(Path(__file__).resolve().parents[2] / ".env")

DEFAULT_BASE_URL = ""
SYNC_PATH = "channel/channelAccount/syncAccountInfo/{account}"


class MarketAdminAuthError(RuntimeError):
    pass


@dataclass
class SyncResult:
    account: str
    ok: bool
    code: int | None
    message: str
    elapsed_ms: int
    raw: Any


class MarketAdminClient:
    """market-admin 测试环境客户端。登录后可调用账号同步接口。"""

    def __init__(
        self,
        base_url: str | None = None,
        username: str | None = None,
        password: str | None = None,
        login_code: str | None = None,
        timeout: int = 60,
        session: requests.Session | None = None,
    ) -> None:
        configured_url = base_url or os.getenv("MARKET_ADMIN_BASE_URL") or DEFAULT_BASE_URL
        if not configured_url.startswith(("http://", "https://")):
            raise ValueError("请配置 MARKET_ADMIN_BASE_URL 或传入 base_url")
        self.base_url = configured_url.rstrip("/") + "/"
        self.username = username or os.getenv("MARKET_ADMIN_LOGIN_USER", "").strip()
        self.password = password if password is not None else os.getenv("MARKET_ADMIN_LOGIN_PASSWORD", "")
        self.login_code = login_code if login_code is not None else os.getenv("MARKET_ADMIN_LOGIN_CODE", "123456")
        self.timeout = timeout
        self.session = session or requests.Session()
        self.session.headers.update(
            {
                "User-Agent": "agent-auto-test/market-admin-client",
                "Accept": "application/json, text/plain, */*",
            }
        )
        self._logged_in = False

    def _url(self, path: str) -> str:
        return urljoin(self.base_url, path.lstrip("/"))

    def login(self, force: bool = False) -> None:
        if self._logged_in and not force:
            return
        if not self.username or not self.password:
            raise MarketAdminAuthError("缺少登录账号：请设置 MARKET_ADMIN_LOGIN_USER / MARKET_ADMIN_LOGIN_PASSWORD")
        resp = self.session.post(
            self._url("login"),
            data={
                "username": self.username,
                "password": self.password,
                "photo": "",
                "code": self.login_code,
            },
            timeout=self.timeout,
            allow_redirects=False,
        )
        cookie = self.session.cookies.get("shiroCookie")
        if resp.status_code not in (200, 302) or not cookie:
            raise MarketAdminAuthError(
                f"登录失败: status={resp.status_code} body={resp.text[:200]}"
            )
        self._logged_in = True

    def _is_unauth(self, resp: requests.Response) -> bool:
        if resp.status_code in (401, 403):
            return True
        if resp.headers.get("sessionstatus") == "timeout":
            return True
        if "login" in resp.url.lower() and resp.status_code in (200, 302):
            try:
                payload = resp.json()
            except ValueError:
                return True
            return str(payload.get("code")) == "401" or payload.get("code") == 401
        try:
            payload = resp.json()
        except ValueError:
            return False
        return payload.get("code") == 401

    def request(self, method: str, path: str, **kwargs) -> requests.Response:
        self.login()
        resp = self.session.request(method, self._url(path), timeout=self.timeout, **kwargs)
        if self._is_unauth(resp):
            self.login(force=True)
            resp = self.session.request(method, self._url(path), timeout=self.timeout, **kwargs)
            if self._is_unauth(resp):
                raise MarketAdminAuthError("接口仍返回未登录，请检查账号或会话")
        return resp

    def sync_account_info(self, account: str) -> SyncResult:
        account = str(account).strip()
        started = time.perf_counter()
        resp = self.request("GET", SYNC_PATH.format(account=account))
        elapsed_ms = int((time.perf_counter() - started) * 1000)
        try:
            payload = resp.json()
        except ValueError:
            return SyncResult(
                account=account,
                ok=False,
                code=resp.status_code,
                message=resp.text[:300] or f"HTTP {resp.status_code}",
                elapsed_ms=elapsed_ms,
                raw=resp.text,
            )
        code = payload.get("code")
        message = str(payload.get("message") or payload.get("msg") or "")
        return SyncResult(
            account=account,
            ok=resp.status_code == 200 and code in (200, "200", 0, "0"),
            code=code if isinstance(code, int) else resp.status_code,
            message=message or "ok",
            elapsed_ms=elapsed_ms,
            raw=payload,
        )

    def sync_accounts(self, accounts: list[str], interval_s: float = 0.2) -> list[SyncResult]:
        results: list[SyncResult] = []
        unique: list[str] = []
        seen: set[str] = set()
        for account in accounts:
            account = str(account).strip()
            if not account or account in seen:
                continue
            seen.add(account)
            unique.append(account)
        for i, account in enumerate(unique):
            results.append(self.sync_account_info(account))
            if i < len(unique) - 1 and interval_s > 0:
                time.sleep(interval_s)
        return results
