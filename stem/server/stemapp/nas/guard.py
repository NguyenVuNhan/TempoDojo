"""Decides who may reach what, before any route runs. Anything not listed here is refused."""

import hmac
import ipaddress
import re
import socket
import threading
import time
from contextlib import nullcontext
from urllib.parse import urlsplit

from starlette.concurrency import run_in_threadpool
from starlette.datastructures import Headers, MutableHeaders
from starlette.responses import JSONResponse

from stemapp.nas.config import Config
from stemapp.nas.db import Database
from stemapp.nas.library import has_room
from stemapp.nas.people import People, fingerprint

SESSION_COOKIE = "__Host-session"
DEVICE_COOKIE = "__Host-device"
WORKER_KEY = "worker_key"
APP_KEY = "app_key"  # Cloudflare's, see routes_app.py
# Only good for reporting failed updates, so changing it never disturbs a song in progress.
REPORT_KEY = "report_key"
# Reachable without signing in.
OPEN = {
    ("GET", "/api/health"),
    ("GET", "/api/me"),
    ("POST", "/api/setup"),
    ("POST", "/api/sign-in"),
    ("POST", "/api/sign-out"),
    ("POST", "/api/join"),
    ("POST", "/api/join/check"),
}
MB = 1_000_000
LARGEST_SONG = 300 * MB
TOO_BIG = "This file is too big. The limit is 300 MB."
_SAFE = {"GET", "HEAD"}
_POLICY = (
    "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline';"
    " img-src 'self' data:; connect-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'"
)


class Busy:
    """Counts the requests that are running on both ports, each of which has a thread of its own."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self.count = 0

    def __enter__(self) -> None:
        with self._lock:
            self.count += 1

    def __exit__(self, *_error) -> None:
        with self._lock:
            self.count -= 1


class _TooBig(Exception):
    pass


def _limit(method: str, path: str) -> int:
    if (method, path) == ("POST", "/api/songs"):
        return LARGEST_SONG + MB  # the form around the file
    if (method, path) in OPEN or path.startswith("/deploy/"):
        return 16_000
    if method == "PUT" and path.startswith("/worker/jobs/") and path.endswith("/files/video.mp4"):
        return LARGEST_SONG
    return 20 * MB if path.startswith("/worker/") else 2 * MB


def _is_private(address: str) -> bool:
    try:
        return ipaddress.ip_address(address).is_private
    except ValueError:
        return False


class Guard:
    def __init__(self, app, config: Config, database: Database, people: People, busy: Busy) -> None:
        self._app = app
        self._busy = busy
        self._config = config
        self._database = database
        self._people = people
        parts = urlsplit(config.address)
        self._name = (parts.hostname or "").lower()
        self._origins = {config.address.lower()}
        self._public: tuple[float, set[str]] = (float("-inf"), set())

    async def __call__(self, scope, receive, send) -> None:
        if scope["type"] != "http":
            await self._app(scope, receive, send)
            return
        with nullcontext() if scope["path"].startswith("/internal/") else self._busy:
            await self._http(scope, receive, send)

    async def _http(self, scope, receive, send) -> None:
        headers = Headers(scope=scope)
        method, path = scope["method"], scope["path"]
        started = over_limit = False

        async def send_safely(message) -> None:
            nonlocal started
            if over_limit and not started and not refusing:
                return  # FastAPI's own answer to a request cut short; the real one follows
            if message["type"] == "http.response.start":
                started = True
                out = MutableHeaders(scope=message)
                out["Content-Security-Policy"] = _POLICY
                out["X-Content-Type-Options"] = "nosniff"
                out["Referrer-Policy"] = "no-referrer"
                if path.startswith(("/api/", "/worker/", "/deploy/", "/internal/")):
                    out.setdefault("Cache-Control", "no-store")
            await send(message)

        refusing = False

        async def refuse(status: int, detail: str) -> None:
            nonlocal refusing
            refusing = True
            await JSONResponse({"detail": detail}, status)(scope, receive, send_safely)

        host = headers.get("host", "").lower()
        if urlsplit(f"//{host}").hostname not in {self._name, "localhost", "127.0.0.1"}:
            return await refuse(400, "Unknown address.")
        scope.setdefault("state", {})["address"], from_proxy = self._caller(scope, headers)

        if path.startswith("/internal/"):
            peer = scope["client"][0] if scope.get("client") else ""
            if "x-real-ip" in headers or (not from_proxy and peer not in ("127.0.0.1", "::1")):
                return await refuse(401, "Private endpoint.")
        elif path.startswith("/worker/"):
            if not await run_in_threadpool(self._has_key, WORKER_KEY, headers.get("authorization", "")):
                return await refuse(401, "Wrong key.")
        elif path.startswith("/deploy/"):
            if not await run_in_threadpool(self._has_key, REPORT_KEY, headers.get("authorization", "")):
                return await refuse(401, "Wrong key.")
        elif path.startswith("/api/"):
            origin = headers.get("origin")
            allowed = self._allowed_origins(host) | ({None} if self._config.sign_in else set())
            if method not in _SAFE and (origin and origin.lower()) not in allowed:
                return await refuse(403, "This request came from another site.")
            session = _cookie(headers, SESSION_COOKIE)
            person = await run_in_threadpool(self._people.who, session) if session else None
            if person is not None and not person.owner:
                person = None  # from before other people used codes instead, see passes.py
            if not self._config.sign_in and path != "/api/health":
                if not await run_in_threadpool(self._near, scope["state"]["address"], from_proxy):
                    return await refuse(403, "This only opens at home.")
                person = await run_in_threadpool(self._people.the_owner)
            if person is None and (method, path) not in OPEN:
                return await refuse(401, "Sign in first.")
            scope["state"]["person"] = person
            scope["state"]["session"] = session
            scope["state"]["device"] = _cookie(headers, DEVICE_COOKIE)
        elif method not in _SAFE:
            return await refuse(405, "Not allowed.")
        scope["state"]["near"] = lambda: self._near(scope["state"]["address"], from_proxy)

        limit = _limit(method, path)
        too_big = TOO_BIG if path == "/api/songs" else "This request is too big."
        length = headers.get("content-length", "")
        if re.fullmatch(r"\d+", length) and int(length) > limit:
            return await refuse(413, too_big)
        if (method, path) == ("POST", "/api/songs") and not has_room(self._config.data_dir, int(length or 0)):
            return await refuse(507, "Not enough disk space.")
        seen = 0

        async def receive_some():
            nonlocal seen, over_limit
            message = await receive()
            seen += len(message.get("body", b""))
            if seen > limit:
                over_limit = True
                raise _TooBig
            return message

        try:
            await self._app(scope, receive_some, send_safely)
        except _TooBig:
            pass
        if over_limit and not started:
            await refuse(413, too_big)

    def _allowed_origins(self, host: str) -> set[str]:
        name = urlsplit(f"//{host}").hostname
        local = {f"http://{host}"} if name in {"localhost", "127.0.0.1"} else set()
        return self._origins | local

    def _caller(self, scope, headers: Headers) -> tuple[str, bool]:
        peer = scope["client"][0] if scope.get("client") else ""
        if self._config.proxy and peer == self._config.proxy:
            return headers.get("x-real-ip", "").strip(), True
        return peer, False

    def _near(self, address: str, from_proxy: bool) -> bool:
        """Whether the caller is in the studio. Decides the sound quality, and without sign-in also who gets in."""
        if self._config.proxy and not from_proxy:
            return False
        return _is_private(address) or address in self._public_addresses()

    def _public_addresses(self) -> set[str]:
        """The studio's own address as the internet sees it, which some routers show for people inside."""
        checked, found = self._public
        if time.monotonic() - checked > (600 if found else 10):
            try:
                found = {info[4][0] for info in socket.getaddrinfo(self._name, 443)}
            except OSError:
                found = set()
            self._public = (time.monotonic(), found)
        return found

    def _has_key(self, name: str, header: str) -> bool:
        wanted = self._database.get(name)
        kind, _, key = header.partition(" ")
        return wanted is not None and kind == "Bearer" and hmac.compare_digest(fingerprint(key), wanted)


def _cookie(headers: Headers, name: str) -> str | None:
    for pair in headers.get("cookie", "").split(";"):
        key, _, value = pair.strip().partition("=")
        if key == name and value:
            return value
    return None
