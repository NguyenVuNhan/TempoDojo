import hashlib
import json
import subprocess
from dataclasses import replace
from pathlib import Path
from zipfile import ZipFile

import pytest

from deploy.package import package
from deploy.release import Release, extract, select, verify

MANIFEST = json.loads((Path(__file__).parent / "fixtures/release.json").read_text())


def published(build=12, **changes):
    return dict(
        repository="NguyenVuNhan/practice-player",
        private=True,
        tag_name=f"main-{build}",
        target_commitish=MANIFEST["commit"],
        draft=False,
        prerelease=False,
        assets=[dict(name=name, state="uploaded") for name in ("worker.zip", "release.json")],
        manifest=dict(MANIFEST, build=build),
    ) | changes


def test_highest_published_build_on_any_page():
    rows = [published(), published(10), published(13, draft=True), published(9)]
    candidate = select(rows, 0)
    assert candidate.to_dict() == MANIFEST
    assert Release.from_dict(json.loads(json.dumps(candidate.to_dict()))) == candidate
    assert select(rows + [published(10)], 12) is None


@pytest.mark.parametrize("changes", [
    dict(repository="someone/practice-player"), dict(private=False), dict(prerelease=True),
    dict(tag_name="main-13"), dict(target_commitish="d" * 40),
    dict(assets=[dict(name="release.json", state="uploaded")]),
    dict(assets=[dict(name="release.json", state="uploaded"), dict(name="worker.zip", state="starter")]),
])
def test_skip_ineligible_release(changes):
    assert select([published(**changes), published(10)], 0).build == 10


@pytest.mark.parametrize("changes", [
    dict(image=MANIFEST["image"].replace("ghcr.io", "other.example")),
    dict(image=MANIFEST["image"][:-1]), dict(bundle="../worker.zip"), dict(sha256="a"),
    dict(protocol=[2, 1]), dict(schema=[False, 1]), dict(target_schema=2),
    dict(build=True), dict(commit="main"),
])
def test_invalid_manifest(changes):
    with pytest.raises(ValueError):
        Release.from_dict(MANIFEST | changes)
    assert select([published(manifest=MANIFEST | changes)], 0) is None


def test_conflicting_builds_fail_closed():
    conflict = published(manifest=MANIFEST | dict(sha256="d" * 64))
    with pytest.raises(ValueError):
        select([published(), conflict], 0)


@pytest.fixture
def bundle(tmp_path):
    path = tmp_path / "worker.zip"
    commit = subprocess.check_output(["git", "rev-parse", "HEAD"], text=True).strip()
    assert package(path) == commit
    digest = hashlib.sha256(path.read_bytes()).hexdigest()
    return path, Release.from_dict(MANIFEST | dict(commit=commit, sha256=digest))


def test_bundle_contains_only_worker_sources_and_project_files(bundle, tmp_path):
    path, release = bundle
    verify(path, release.sha256)
    destination = tmp_path / "stage"
    extract(path, destination, release)
    files = {p.relative_to(destination).as_posix() for p in destination.rglob("*") if p.is_file()}
    assert files == {
        "uv.lock", "pyproject.toml", "server/stemapp/__init__.py",
        "server/stemapp/shared.py", "server/stemapp/beat_repair.py",
        *subprocess.check_output(["git", "ls-files", "server/stemapp/worker/*.py"], text=True).splitlines(),
    }
    with pytest.raises(FileExistsError):
        extract(path, destination, release)


def test_bundle_must_match_commit_and_digest_before_writing(bundle, tmp_path):
    path, release = bundle
    destination = tmp_path / "stage"
    with pytest.raises(ValueError):
        extract(path, destination, replace(release, commit="0" * 40))
    path.write_bytes(path.read_bytes() + b"altered")
    with pytest.raises(ValueError):
        verify(path, release.sha256)
    with pytest.raises(ValueError):
        extract(path, destination, release)
    assert not destination.exists()


@pytest.mark.parametrize("name", ["../escape", r"..\escape", "C:/outside", "server/stemapp/nas/app.py"])
def test_reject_unsafe_archive_before_writing(bundle, tmp_path, name):
    path, release = bundle
    with ZipFile(path, "a") as archive:
        archive.writestr(name, b"invalid")
    digest = hashlib.sha256(path.read_bytes()).hexdigest()
    with pytest.raises(ValueError):
        extract(path, tmp_path / "stage", replace(release, sha256=digest))
    assert not (tmp_path / "stage").exists()
    assert not (tmp_path / "escape").exists()
