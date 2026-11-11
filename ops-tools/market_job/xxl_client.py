from __future__ import annotations

import json
import os
from pathlib import Path
from typing import Any
from urllib.parse import urljoin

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

DEFAULT_XXL_BASE = ""
STD_HANDLER = "ttStdAutoDeliveryStartByRule"


class XxlJobAuthError(RuntimeError):
    pass


class XxlJobClient:
    """xxl-job-admin 客户端：登录后可按 handler 触发任务。"""

    def __init__(
        self,
        base_url: str | None = None,
        username: str | None = None,
        password: str | None = None,
        timeout: int = 30,
        session: requests.Session | None = None,
    ) -> None:
        configured_url = base_url or os.getenv("XXL_JOB_ADMIN_BASE_URL") or DEFAULT_XXL_BASE
        if not configured_url.startswith(("http://", "https://")):
            raise ValueError("请配置 XXL_JOB_ADMIN_BASE_URL 或传入 base_url")
        self.base_url = configured_url.rstrip("/") + "/"
        self.username = username or os.getenv("XXL_JOB_ADMIN_USER", "").strip()
        self.password = password if password is not None else os.getenv("XXL_JOB_ADMIN_PASSWORD", "")
        self.timeout = timeout
        self.session = session or requests.Session()
        self._logged_in = False

    def _url(self, path: str) -> str:
        return urljoin(self.base_url, path.lstrip("/"))

    def login(self, force: bool = False) -> None:
        if self._logged_in and not force:
            return
        if not self.username or not self.password:
            raise XxlJobAuthError("缺少 XXL 登录账号：请设置 XXL_JOB_ADMIN_USER / XXL_JOB_ADMIN_PASSWORD")
        resp = self.session.post(
            self._url("login"),
            data={"userName": self.username, "password": self.password},
            timeout=self.timeout,
        )
        # xxl-job 成功通常返回 {"code":200,...}，并种 cookie
        ok = False
        try:
            payload = resp.json()
            ok = resp.status_code == 200 and int(payload.get("code", 0)) == 200
        except ValueError:
            ok = resp.status_code == 200 and bool(self.session.cookies)
        if not ok:
            raise XxlJobAuthError(f"XXL 登录失败: status={resp.status_code} body={resp.text[:200]}")
        self._logged_in = True

    def find_job_by_handler(self, executor_handler: str) -> dict[str, Any]:
        self.login()
        resp = self.session.post(
            self._url("jobinfo/pageList"),
            data={
                "jobGroup": 0,
                "triggerStatus": -1,
                "jobDesc": "",
                "executorHandler": executor_handler,
                "author": "",
                "start": 0,
                "length": 20,
            },
            timeout=self.timeout,
        )
        resp.raise_for_status()
        data = (resp.json() or {}).get("data") or []
        if not data:
            raise RuntimeError(f"未找到 XXL 任务 handler={executor_handler}")
        # 优先精确匹配 handler
        for row in data:
            if row.get("executorHandler") == executor_handler:
                return row
        return data[0]

    def trigger(self, job_id: int, executor_param: str = "", address_list: str = "") -> dict[str, Any]:
        self.login()
        resp = self.session.post(
            self._url("jobinfo/trigger"),
            data={
                "id": job_id,
                "executorParam": executor_param,
                "addressList": address_list,
            },
            timeout=self.timeout,
        )
        resp.raise_for_status()
        try:
            payload = resp.json()
        except ValueError:
            payload = {"raw": resp.text}
        code = payload.get("code") if isinstance(payload, dict) else None
        ok = resp.status_code == 200 and (code is None or int(code) == 200)
        return {"ok": ok, "status_code": resp.status_code, "body": payload, "job_id": job_id}
