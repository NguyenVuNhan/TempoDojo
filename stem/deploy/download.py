"""Private release discovery for both hosts. Credentials stay on the API origin."""
from __future__ import annotations

import json
import os
import re
from http.client import HTTPException
from pathlib import Path
from urllib.request import HTTPRedirectHandler, Request, build_opener

from deploy.release import MANIFEST, REPOSITORY, Release, select, verify


class Unavailable(RuntimeError):
    """GitHub or the connection to it, which may well work the next time."""


class Redirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        if not newurl.startswith("https://"):
            raise ValueError("Unsafe release redirect")
        redirected = super().redirect_request(req, fp, code, msg, headers, newurl)
        if redirected:
            redirected.remove_header("Authorization")
        return redirected


def _get(path: str, asset: bool = False) -> bytes:
    try:
        token = Path(os.environ["STEMAPP_GITHUB_TOKEN_FILE"]).read_text().strip()
        if not token:
            raise ValueError
        request = Request(f"https://api.github.com/repos/{REPOSITORY}{path}")
        request.add_header("Accept", "application/octet-stream" if asset else "application/vnd.github+json")
        request.add_unredirected_header("Authorization", "Bearer " + token)
        with build_opener(Redirect()).open(request, timeout=30) as response:
            limit = (64 if asset else 16) * 2**20
            data = response.read(limit + 1)
            if len(data) > limit:
                raise ValueError
            return data
    except (OSError, HTTPException, ValueError, KeyError):
        raise Unavailable("Private release download failed") from None


def _json(path, **kwargs):
    try:
        return json.loads(_get(path, **kwargs))
    except ValueError:
        raise RuntimeError("Malformed GitHub response") from None


def _asset(row, name):
    for asset in row["assets"]:
        if asset["name"] == name and type(asset.get("id")) is int:
            return f"/releases/assets/{asset['id']}"
    raise ValueError("Missing release asset")


def latest(installed: int) -> Release | None:
    repo = _json("")
    if repo.get("full_name") != REPOSITORY or repo.get("private") is not True:
        raise RuntimeError("Expected private release repository")
    page = 1
    builds = {}
    while True:
        rows = _json(f"/releases?page={page}&per_page=100")
        for row in rows:
            tag = re.fullmatch(r"main-([1-9][0-9]*)", row["tag_name"])
            if not tag or row["draft"] or row["prerelease"] or int(tag[1]) <= installed:
                continue
            assets = row.get("assets", [])
            if len(assets) == 2 and any(a["name"] == MANIFEST and a["state"] == "uploaded" for a in assets):
                builds.setdefault(int(tag[1]), []).append(row)
        if len(rows) < 100:
            break
        page += 1
    for build in sorted(builds, reverse=True):
        candidates = []
        for row in builds[build]:
            manifest = _json(_asset(row, MANIFEST), asset=True)
            candidates.append(dict(row, repository=REPOSITORY, private=True, manifest=manifest))
        release = select(candidates, installed)
        if release:
            return release
    return None


def bundle(release: Release, destination: Path) -> None:
    row = _json(f"/releases/tags/main-{release.build}")
    destination.write_bytes(_get(_asset(row, release.bundle), asset=True))
    verify(destination, release.sha256)
