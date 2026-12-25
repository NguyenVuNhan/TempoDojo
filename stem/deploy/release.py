"""Release contract shared by both host updaters and CI. Standard library only."""

from __future__ import annotations

import hashlib
import re
from dataclasses import asdict, dataclass
from io import BytesIO
from pathlib import Path
from zipfile import ZipFile

REPOSITORY = "NguyenVuNhan/practice-player"
IMAGE = "ghcr.io/nguyenvunhan/practice-player-nas"
BUNDLE = "worker.zip"
MANIFEST = "release.json"


def _bounds(pair) -> tuple[int, int]:
    if (not isinstance(pair, (list, tuple)) or len(pair) != 2
            or any(type(n) is not int for n in pair) or not 0 <= pair[0] <= pair[1]):
        raise ValueError("invalid compatibility range")
    return tuple(pair)


@dataclass(frozen=True)
class Release:
    build: int
    commit: str
    image: str
    bundle: str
    sha256: str
    protocol: tuple[int, int]
    schema: tuple[int, int]
    target_schema: int

    @classmethod
    def from_dict(cls, data: dict) -> "Release":
        try:
            fields = dict(data)
            fields["protocol"] = _bounds(fields["protocol"])
            fields["schema"] = _bounds(fields["schema"])
            item = cls(**fields)
        except (KeyError, TypeError) as exc:
            raise ValueError("incomplete release metadata") from exc
        if (type(item.build) is not int or item.build <= 0
                or type(item.target_schema) is not int
                or not item.schema[0] <= item.target_schema <= item.schema[1]
                or item.bundle != BUNDLE
                or not isinstance(item.commit, str) or not re.fullmatch("[a-f0-9]{40}", item.commit)
                or not isinstance(item.sha256, str) or not re.fullmatch("[a-f0-9]{64}", item.sha256)
                or not isinstance(item.image, str)
                or not re.fullmatch(re.escape(IMAGE) + "@sha256:[a-f0-9]{64}", item.image)):
            raise ValueError("invalid release identity or schema")
        return item

    def to_dict(self) -> dict:
        return {**asdict(self), "protocol": list(self.protocol), "schema": list(self.schema)}


def select(releases: list[dict], installed: int) -> Release | None:
    """Pass all GitHub pages flattened. Enrich each release with repository and
    private from the repository API and manifest from the release.json asset.
    """
    candidates = {}
    for row in releases:
        if (row.get("repository") != REPOSITORY or row.get("private") is not True
                or row.get("draft") is not False or row.get("prerelease") is not False):
            continue
        assets = row.get("assets")
        if not isinstance(assets, list) or len(assets) != 2:
            continue
        uploaded = [a.get("name") for a in assets if isinstance(a, dict) and a.get("state") == "uploaded"]
        if BUNDLE not in uploaded or MANIFEST not in uploaded:
            continue
        try:
            item = Release.from_dict(row.get("manifest"))
        except ValueError:
            continue
        if (item.build <= installed or row.get("tag_name") != f"main-{item.build}"
                or row.get("target_commitish") != item.commit):
            continue
        if candidates.setdefault(item.build, item) != item:
            raise ValueError(f"conflicting releases for build {item.build}")
    return max(candidates.values(), key=lambda item: item.build, default=None)


def _verified_bytes(path: Path, sha256: str) -> bytes:
    data = path.read_bytes()
    if hashlib.sha256(data).hexdigest() != sha256:
        raise ValueError("worker bundle checksum mismatch")
    return data


def verify(path: Path, sha256: str) -> None:
    _verified_bytes(path, sha256)


PROJECT_FILES = ("pyproject.toml", "uv.lock", "server/stemapp/__init__.py",
                 "server/stemapp/beat_repair.py", "server/stemapp/shared.py")


def extract(path: Path, destination: Path, release: Release) -> None:
    """Validate Git's ZIP commit comment and every path before creating a fresh stage."""
    with ZipFile(BytesIO(_verified_bytes(path, release.sha256))) as archive:
        if archive.comment != release.commit.encode("ascii"):
            raise ValueError("worker bundle commit mismatch")
        names = set()
        for member in archive.infolist():
            name = member.orig_filename
            if name in ("server/", "server/stemapp/", "server/stemapp/worker/"):
                continue
            if name not in PROJECT_FILES and not re.fullmatch("server/stemapp/worker/[a-z_][a-z0-9_]*[.]py", name):
                raise ValueError("unexpected worker bundle path")
            if name in names:
                raise ValueError("duplicate worker bundle path")
            names.add(name)
        if not names.issuperset((*PROJECT_FILES, "server/stemapp/worker/__main__.py")):
            raise ValueError("incomplete worker bundle")
        destination.mkdir(parents=True)
        archive.extractall(destination)
