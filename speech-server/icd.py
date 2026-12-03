"""ICD-11 diagnosis codes via WHO's ICD-API.

Only the diagnosis phrase (e.g. "acute upper respiratory infection") is sent,
never patient details. Two ways to run it:

* WHO's cloud API (https://id.who.int): register at icd.who.int/icdapi and put
  ICD_CLIENT_ID / ICD_CLIENT_SECRET in .env. Tokens last about an hour and are
  refreshed automatically.
* A locally installed ICD-API (WHO's free container): set ICD_API_URL to it;
  no keys needed and nothing leaves the clinic.
"""

from __future__ import annotations

import base64
import json
import re
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from collections import OrderedDict

TOKEN_URL = "https://icdaccessmanagement.who.int/connect/token"
DEFAULT_RELEASE = "2025-01"


class IcdError(Exception):
    pass


def _strip_tags(s: str) -> str:
    return re.sub(r"<[^>]+>", "", s or "").strip()


class IcdClient:
    def __init__(self, base_url: str, client_id: str = "", client_secret: str = "", release: str = "", language: str = "en", timeout: float = 10.0):
        self.base = (base_url or "https://id.who.int").rstrip("/")
        self.client_id, self.client_secret = client_id, client_secret
        self.release = release
        self.language = language or "en"
        self.timeout = timeout
        self._token: str | None = None
        self._token_expiry = 0.0
        self._lock = threading.Lock()
        self._cache: "OrderedDict[str, list[dict]]" = OrderedDict()

    @property
    def cloud(self) -> bool:
        return self.base.startswith("https://id.who.int")

    @property
    def configured(self) -> bool:
        return not self.cloud or bool(self.client_id and self.client_secret)

    def describe(self) -> dict:
        return {"enabled": self.configured, "source": "who-cloud" if self.cloud else "local", "release": self.release or None}

    # -- HTTP --------------------------------------------------------------
    def _open(self, req: urllib.request.Request) -> dict:
        try:
            with urllib.request.urlopen(req, timeout=self.timeout) as res:
                return json.loads(res.read().decode("utf-8"))
        except urllib.error.HTTPError as e:
            if e.code in (401, 403):
                raise IcdError("WHO rejected the ICD-11 keys. Check ICD_CLIENT_ID and ICD_CLIENT_SECRET in speech-server/.env.") from e
            raise IcdError(f"ICD-11 service returned HTTP {e.code}.") from e
        except (urllib.error.URLError, TimeoutError, OSError) as e:
            raise IcdError(f"Cannot reach the ICD-11 service at {self.base} ({getattr(e, 'reason', e)}).") from e
        except json.JSONDecodeError as e:
            raise IcdError("Unexpected reply from the ICD-11 service.") from e

    def _bearer(self) -> dict:
        if not self.cloud:
            return {}
        with self._lock:
            if self._token and time.time() < self._token_expiry - 60:
                return {"Authorization": f"Bearer {self._token}"}
            basic = base64.b64encode(f"{self.client_id}:{self.client_secret}".encode()).decode()
            body = urllib.parse.urlencode({"grant_type": "client_credentials", "scope": "icdapi_access"}).encode()
            req = urllib.request.Request(
                TOKEN_URL, data=body, method="POST",
                headers={"Authorization": f"Basic {basic}", "Content-Type": "application/x-www-form-urlencoded"},
            )
            data = self._open(req)
            self._token = data.get("access_token")
            if not self._token:
                raise IcdError("WHO did not return an ICD-11 access token.")
            self._token_expiry = time.time() + float(data.get("expires_in", 3600))
            return {"Authorization": f"Bearer {self._token}"}

    def _get(self, path: str, params: dict | None = None) -> dict:
        url = f"{self.base}{path}" + (f"?{urllib.parse.urlencode(params)}" if params else "")
        headers = {"Accept": "application/json", "Accept-Language": self.language, "API-Version": "v2", **self._bearer()}
        return self._open(urllib.request.Request(url, headers=headers))

    def _release_id(self) -> str:
        if self.release:
            return self.release
        try:
            data = self._get("/icd/release/11/mms")
            latest = data.get("latestRelease") or ""
            m = re.search(r"/11/([^/]+)/mms", latest)
            self.release = m.group(1) if m else DEFAULT_RELEASE
        except IcdError:
            self.release = DEFAULT_RELEASE
        return self.release

    # -- search ------------------------------------------------------------
    def search(self, query: str, limit: int = 6) -> list[dict]:
        if not self.configured:
            raise IcdError("ICD-11 coding is not set up. Add ICD_CLIENT_ID and ICD_CLIENT_SECRET to speech-server/.env (free from icd.who.int/icdapi).")
        q = re.sub(r"\s+", " ", query).strip()[:200]
        if len(q) < 3:
            return []
        key = q.lower()
        if key in self._cache:
            self._cache.move_to_end(key)
            return self._cache[key][:limit]
        release = self._release_id()
        data = self._get(
            f"/icd/release/11/{release}/mms/search",
            {"q": q, "flatResults": "true", "highlightingEnabled": "false", "useFlexisearch": "true"},
        )
        results = []
        for e in data.get("destinationEntities") or []:
            code = e.get("theCode")
            if not code:
                continue  # chapters/blocks have no code
            results.append({"code": code, "title": _strip_tags(e.get("title", "")), "uri": e.get("id", ""), "score": e.get("score")})
            if len(results) >= 12:
                break
        self._cache[key] = results
        while len(self._cache) > 1000:
            self._cache.popitem(last=False)
        return results[:limit]


def load_icd(base_url: str, client_id: str, client_secret: str, release: str, language: str = "en"):
    """module:Class specs (tests) or an IcdClient."""
    if base_url and ":" in base_url and not base_url.startswith("http"):
        module_name, _, cls_name = base_url.partition(":")
        module = __import__(module_name, fromlist=[cls_name])
        return getattr(module, cls_name)()
    return IcdClient(base_url, client_id, client_secret, release, language)
