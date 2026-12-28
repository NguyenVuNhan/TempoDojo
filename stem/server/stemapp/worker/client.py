"""Talks to the NAS. The PC always calls the NAS, never the other way round."""

import http.client
import json
import logging
import ssl
import threading
import time
from collections.abc import Callable
from pathlib import Path
from typing import Any, BinaryIO, TypeVar
from urllib.parse import quote, urlsplit

from stemapp.shared import PROTOCOL, SECTIONS_PROTOCOL

logger = logging.getLogger(__name__)

T = TypeVar("T")
FIRST_WAIT = 1
LONGEST_WAIT = 60


class Offline(Exception):
    """The NAS can't be reached, or can't answer now. Trying again later makes sense."""


class NasFull(Exception):
    pass


class DiskError(Exception):
    """The file can't be written on this PC."""


class Rejected(Exception):
    """The NAS will never accept this, so trying again is pointless."""

    def __init__(self, message: str, status: int = 0) -> None:
        super().__init__(message)
        self.status = status


class Refused(Exception):
    """The NAS won't talk to this worker until someone changes something."""


class Gone(Exception):
    def __init__(self, reason: str) -> None:
        super().__init__(reason)
        self.reason = reason


class Missing(Exception):
    def __init__(self, paths: list[str]) -> None:
        super().__init__(f"{len(paths)} files missing")
        self.paths = paths


def _write(file: BinaryIO, content: bytes) -> None:
    file.write(content)


class Nas:
    """Not for use from two threads at once; make one for each."""

    def __init__(self, address: str, key: str) -> None:
        parts = urlsplit(address)
        local = parts.hostname in ("localhost", "127.0.0.1")
        if parts.scheme != "https" and not (parts.scheme == "http" and local):
            raise ValueError("The NAS address must start with https://")
        self._parts = parts
        self._key = key
        self._connection: http.client.HTTPConnection | None = None

    def close(self) -> None:
        if self._connection is not None:
            self._connection.close()
            self._connection = None

    def _open(self) -> http.client.HTTPConnection:
        if self._connection is None:
            host, port = self._parts.hostname or "", self._parts.port
            if self._parts.scheme == "https":
                self._connection = http.client.HTTPSConnection(
                    host, port, timeout=30, context=ssl.create_default_context()
                )
            else:
                self._connection = http.client.HTTPConnection(host, port, timeout=30)
        return self._connection

    def _send(self, method: str, path: str, body: bytes | None, headers: dict[str, str]) -> http.client.HTTPResponse:
        headers = {"Authorization": f"Bearer {self._key}", **headers}
        reused = self._connection is not None
        while True:
            connection = self._open()
            try:
                connection.request(method, f"/worker{path}", body, headers)
                return connection.getresponse()
            except (ConnectionError, http.client.RemoteDisconnected):
                self.close()
                if not reused:
                    raise
                # The NAS closes connections that sit idle, which is no reason for alarm. Every
                # request here can safely be sent twice.
                reused = False

    def _call(
        self,
        method: str,
        path: str,
        data: Any = None,
        content: bytes | None = None,
        headers: dict[str, str] | None = None,
        save_to: Path | None = None,
    ) -> Any:
        headers = dict(headers or {})
        if data is not None:
            content = json.dumps(data).encode()
            headers["Content-Type"] = "application/json"
        try:
            response = self._send(method, path, content, headers)
            if save_to is not None and response.status == 200:
                self._save(response, save_to)
                if response.length:  # what is still to come when the connection drops
                    raise http.client.IncompleteRead(b"", response.length)
                return None
            answer = response.read()
        except (OSError, http.client.HTTPException) as error:
            self.close()
            raise Offline(f"{type(error).__name__}: {error}") from error
        status = response.status
        if status == 204:
            return None
        try:
            body = json.loads(answer)
        except ValueError:
            body = {}
        if status == 200:
            return body
        if status == 410:
            raise Gone(body.get("reason", "lost"))
        if status == 409 and "missing" in body:
            raise Missing(body["missing"])
        detail = f"{status} {body.get('detail', '')}".strip()
        if status in (401, 409):
            raise Refused(detail)
        if status == 507:
            raise NasFull(detail)
        if status >= 500 or status in (408, 429):
            raise Offline(detail)
        raise Rejected(f"The NAS refused {method} {path}: {detail}", status=status)

    @staticmethod
    def _save(response: http.client.HTTPResponse, target: Path) -> None:
        try:
            file = target.open("wb")
        except OSError as error:
            raise DiskError(str(error)) from error
        with file:
            while content := response.read(1_000_000):
                try:
                    _write(file, content)
                except OSError as error:
                    raise DiskError(str(error)) from error

    def version(self) -> tuple[int, int]:
        low, high = self._call("GET", "/version")["protocol"]
        if type(low) is not int or type(high) is not int or not 0 <= low <= high:
            raise Refused("Invalid NAS protocol range")
        return low, high

    def claim(self, have: str | None) -> dict[str, Any] | None:
        return self._call("POST", "/claim", {"protocol": PROTOCOL, "have": have})

    def download(self, job: str, target: Path) -> None:
        self._call("GET", f"/jobs/{job}/source", save_to=target)

    def alike(self, job: str, seconds: float) -> list[dict[str, Any]]:
        return self._call("GET", f"/jobs/{job}/alike?seconds={seconds:.3f}")

    def download_song(self, job: str, song: str, target: Path) -> None:
        self._call("GET", f"/jobs/{job}/songs/{song}/source", save_to=target)

    def save_print(self, job: str, song: str, text: str) -> None:
        self._call("PUT", f"/jobs/{job}/songs/{song}/print", {"print": text})

    def same(self, job: str, song: str, shift: float) -> None:
        self._call("POST", f"/jobs/{job}/same", {"song": song, "shift": round(shift, 4)})

    def downloaded(self, job: str, about: dict[str, str]) -> None:
        self._call("POST", f"/jobs/{job}/downloaded", about)

    def progress(self, job: str, percent: int, status: str) -> None:
        self._call("POST", f"/jobs/{job}/progress", {"progress": percent, "status": status})

    def received(self, job: str) -> dict[str, str]:
        return self._call("GET", f"/jobs/{job}/files")

    def put(self, job: str, path: str, content: bytes, sha256: str) -> None:
        self._call("PUT", f"/jobs/{job}/files/{quote(path)}", content=content, headers={"X-Sha256": sha256})

    def finish(self, job: str, frames: int, files: dict[str, str]) -> None:
        self._call("POST", f"/jobs/{job}/finish", {"frames": frames, "files": files})

    def fail(self, job: str, reason: str) -> None:
        self._call("POST", f"/jobs/{job}/fail", {"reason": reason})

    def section_claim(self, models: dict[str, str]) -> dict[str, Any] | None:
        return self._call("POST", "/sections/claim", {"protocol": SECTIONS_PROTOCOL, "models": models})

    def section_part(self, task: str, part: str, index: int, target: Path) -> None:
        self._call("GET", f"/sections/{task}/parts/{part}/{index:04d}", save_to=target)

    def section_alive(self, task: str) -> bool:
        return bool(self._call("POST", f"/sections/{task}/alive")["stop"])

    def section_done(self, task: str, raw: dict[str, Any], seconds: float, device: str, peak_mib: int) -> None:
        self._call(
            "POST",
            f"/sections/{task}/done",
            {"raw": raw, "seconds": seconds, "device": device, "peakMiB": peak_mib},
        )

    def section_stopped(self, task: str) -> None:
        self._call("POST", f"/sections/{task}/stopped")

    def section_failed(self, task: str, reason: str) -> None:
        self._call("POST", f"/sections/{task}/failed", {"reason": reason})


def patiently(call: Callable[[], T], stop: threading.Event, limit: float | None = None) -> T | None:
    """Keeps trying while the NAS is out of reach. Returns None if told to stop or past `limit` seconds."""
    wait: float = FIRST_WAIT
    deadline = None if limit is None else time.monotonic() + limit
    while True:
        try:
            return call()
        except Offline as error:
            if deadline is not None:
                remaining = deadline - time.monotonic()
                if remaining <= 0:
                    logger.warning("Can't reach the NAS (%s). Giving up.", error)
                    return None
                wait = min(wait, remaining)
            logger.warning("Can't reach the NAS (%s). Trying again in %.0f s.", error, wait)
        if stop.wait(wait):
            return None
        wait = min(LONGEST_WAIT, wait * 2)
