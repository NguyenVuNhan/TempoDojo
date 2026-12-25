"""Called under the DSM deployment lock. Only DSM may supply X-Real-IP."""

from __future__ import annotations

import ipaddress
import json
import os
import re
import subprocess
import tempfile
import time
from pathlib import Path
from urllib.parse import urlsplit

DEPLOY = Path(__file__).resolve().parents[1]
SLOTS = ("blue", "green")


def _root() -> Path:
    return Path(os.environ.get("STEMAPP_ROUTE", DEPLOY / "route")).resolve()


def _compose(*args: str) -> str:
    cmd = ["docker", "compose", "-f", str(DEPLOY / "compose.yaml"), "--profile", "*", *args]
    return subprocess.check_output(cmd, timeout=120, text=True, stderr=subprocess.PIPE).strip()


def _exec(*args: str) -> str:
    return _compose("exec", "-T", "stem-proxy", *args)


def _include(slot: str) -> str:
    host = urlsplit(os.environ["STEMAPP_ADDRESS"]).netloc.lower()
    if not re.fullmatch(r"[a-z0-9.-]+(:[0-9]+)?", host):
        raise ValueError("Invalid public host")
    subnet = ipaddress.IPv4Network(os.getenv("STEMAPP_NET", "172.30.85") + ".0/24")
    tunnel = ipaddress.IPv4Network(os.getenv("STEMAPP_TUNNEL_NET", "172.30.86") + ".0/24")
    return (f"map $host $slot {{ default {slot}; }}\n"
            f"map $host $public_host {{ default {host}; }}\n"
            f"geo $inside {{ default 0; {subnet} 1; {tunnel} 2; }}\n")


def _sync(directory: Path) -> None:
    if os.name == "posix":
        fd = os.open(directory, os.O_RDONLY)
        try:
            os.fsync(fd)
        finally:
            os.close(fd)


def _write(path: Path, value: str) -> None:
    tmp = path.with_suffix(".tmp")
    with tmp.open("w", encoding="ascii", newline="\n") as stream:
        stream.write(value)
        stream.flush()
        os.fsync(stream.fileno())
    tmp.chmod(0o644)
    os.replace(tmp, path)
    _sync(path.parent)


def bootstrap() -> None:
    root = _root()
    (root / "assets").mkdir(parents=True, exist_ok=True)
    path = root / "upstream.conf"
    before = path.read_text("ascii") if path.exists() else None
    wanted = _include(route() or "closed")
    if before != wanted:  # new, or the settings or this script changed
        _write(path, wanted)
    _compose("up", "-d", "--no-recreate", "stem-proxy")
    # The container counts as started a moment before nginx answers.
    deadline = time.monotonic() + 30
    while True:
        try:
            _live()
            break
        except subprocess.SubprocessError:
            if time.monotonic() >= deadline:
                raise
        time.sleep(.25)
    if before not in (None, wanted):
        _exec("nginx", "-s", "reload")
    try:
        _tunnel()
    except (subprocess.SubprocessError, OSError):  # the site and its updates work without it
        print("The tunnel to Cloudflare could not be started.")


def _tunnel() -> None:
    if os.getenv("STEMAPP_TUNNEL_TOKEN_FILE"):
        _compose("up", "-d", "--no-deps", "stem-tunnel")  # leaves it alone unless its settings changed
    else:
        _compose("rm", "-sf", "stem-tunnel")


def route() -> str | None:
    path = _root() / "upstream.conf"
    if not path.exists():
        return None
    first = path.read_text("ascii").splitlines()[0]
    for name in (*SLOTS, "closed"):
        if first == f"map $host $slot {{ default {name}; }}":
            return None if name == "closed" else name
    raise ValueError("Unknown proxy route")


def _get(url: str) -> str:
    return _exec("wget", "-qO-", "-T", "4", "--header", "Host: localhost", url)


def _live() -> str:
    return _get("http://127.0.0.1:8421/slot")


def routed() -> dict | None:
    try:
        slot = _live()
        if slot in SLOTS:
            ready = json.loads(_get("http://127.0.0.1:8421/internal/ready"))
            return dict(ready, slot=slot)
    except (subprocess.SubprocessError, ValueError):
        pass
    return None


def _requests(slot: str) -> int:
    return int(_get(f"http://stem-{slot}:8420/internal/requests"))


def _assets(slot: str) -> None:
    # Preserve hashed names indefinitely, including lazy chunks of prior builds.
    root = _root()
    with tempfile.TemporaryDirectory(dir=root) as directory:
        _compose("cp", f"stem-{slot}:/app/web/assets/.", directory)
        for file in Path(directory).rglob("*"):
            if file.is_symlink():
                raise ValueError("Unexpected symlink in assets")
            if file.is_file():
                dest = root / "assets" / file.relative_to(directory)
                dest.parent.mkdir(parents=True, exist_ok=True)
                if dest.exists():
                    if file.read_bytes() != dest.read_bytes():
                        raise ValueError(f"Immutable asset changed: {dest.name}")
                    continue
                file.chmod(0o644)
                with file.open("r+b") as stream:
                    os.fsync(stream.fileno())
                os.replace(file, dest)
                _sync(dest.parent)


def _workers() -> set[str]:
    # Include kernel start ticks so PID reuse after a proxy restart is harmless.
    return set(_exec("sh", "-ec", """
        for proc in /proc/[0-9]*; do
            if grep -aq '^nginx: worker process' "$proc/cmdline" 2>/dev/null; then
                awk '{ print $1 "-" $22 }' "$proc/stat" 2>/dev/null || :
            fi
        done
    """).splitlines())


def _replace(slot: str, expected_build: int | None) -> None:
    root = _root()
    candidate = root / "candidate.conf"
    _write(candidate, _include(slot))
    _exec("sh", "-ec", """
        sed 's|/route/upstream.conf|/route/candidate.conf|' /etc/nginx/nginx.conf >/tmp/check.conf
        nginx -t -c /tmp/check.conf
    """)
    old = _live()
    workers = _workers()
    if not workers:
        raise RuntimeError("No running nginx workers")
    if old in SLOTS:
        _write(root / (old + ".workers"), "\n".join(workers))
    os.replace(candidate, root / "upstream.conf")
    _sync(root)
    _exec("nginx", "-s", "reload")
    deadline = time.monotonic() + 15
    while time.monotonic() < deadline:
        if expected_build is None:
            if _live() == "closed":
                return
        else:
            result = routed()
            if result and result["slot"] == slot and result["build"] == expected_build:
                return
        time.sleep(.15)
    raise RuntimeError(f"Routed build verification failed for {slot} ({expected_build})")


def switch(slot: str, expected_build: int) -> None:
    if slot not in SLOTS or expected_build <= 0:
        raise ValueError("Invalid release")
    _assets(slot)
    _replace(slot, expected_build)


def close() -> None:
    _replace("closed", None)


def drained(slot: str) -> bool:
    if slot not in SLOTS or route() == slot or _live() == slot:
        return False
    record = _root() / (slot + ".workers")
    if record.exists() and _workers().intersection(record.read_text("ascii").splitlines()):
        return False
    return _requests(slot) == 0
