"""Run by GitHub Actions once every check passed: python -m deploy.publish <build> <commit> <local image> <bundle>"""

import argparse
import hashlib
import json
import shutil
import subprocess
import tempfile
from pathlib import Path

from deploy.release import BUNDLE, IMAGE, MANIFEST, REPOSITORY, Release
from stemapp.nas.db import NEWEST_SCHEMA, SCHEMA
from stemapp.shared import OLDEST_PROTOCOL, PROTOCOL


def _run(*command: str) -> str:
    return subprocess.run(command, check=True, stdout=subprocess.PIPE, text=True).stdout.strip()


def _gh(*args: str) -> str:
    return _run("gh", "release", *args, "--repo", REPOSITORY)


def describe(build: int, commit: str, image: str, bundle: Path) -> Release:
    return Release.from_dict(dict(
        build=build, commit=commit, image=image, bundle=BUNDLE,
        sha256=hashlib.sha256(bundle.read_bytes()).hexdigest(),
        protocol=[OLDEST_PROTOCOL, PROTOCOL], schema=[0, NEWEST_SCHEMA], target_schema=SCHEMA,
    ))


def published(build: int, commit: str) -> bool:
    """A build is never replaced, so repeating a finished run changes nothing."""
    tag = f"main-{build}"
    rows = json.loads(_gh("list", "--limit", "1000", "--json", "tagName,isDraft"))
    if not any(row["tagName"] == tag and not row["isDraft"] for row in rows):
        return False
    with tempfile.TemporaryDirectory() as folder:
        _gh("download", tag, "--pattern", MANIFEST, "--dir", folder)
        there = Release.from_dict(json.loads((Path(folder) / MANIFEST).read_text()))
    if (there.build, there.commit) != (build, commit):
        raise RuntimeError(f"{tag} was already published from another commit")
    return True


def publish(build: int, commit: str, image: str, bundle: Path) -> None:
    release = describe(build, commit, image, bundle)
    if published(build, commit):
        return
    tag = f"main-{build}"
    rows = json.loads(_gh("list", "--limit", "1000", "--json", "tagName,isDraft"))
    if any(row["tagName"] == tag for row in rows):
        _gh("delete", tag, "--yes")  # a draft that an earlier try of this run didn't finish
    with tempfile.TemporaryDirectory() as folder:
        files, check = Path(folder) / "files", Path(folder) / "check"
        files.mkdir()
        shutil.copyfile(bundle, files / BUNDLE)
        (files / MANIFEST).write_text(json.dumps(release.to_dict(), indent=2))
        # Neither machine sees a draft, so they never meet half a release.
        _gh("create", tag, "--draft", "--target", commit, "--title", f"Build {build}", "--notes", "",
            str(files / BUNDLE), str(files / MANIFEST))
        _gh("download", tag, "--dir", str(check))
        for name in (BUNDLE, MANIFEST):
            if (check / name).read_bytes() != (files / name).read_bytes():
                raise RuntimeError(f"{name} was damaged on the way")
        _gh("edit", tag, "--draft=false")


def push(commit: str, local: str) -> str:
    """Returns the pushed image, named by its content."""
    # `latest` is only for the set-up by hand in docs/setup-nas.md. The updater goes by the digest.
    for tag in (commit, "latest"):
        _run("docker", "tag", local, f"{IMAGE}:{tag}")
        _run("docker", "push", "--quiet", f"{IMAGE}:{tag}")
    digests = json.loads(_run("docker", "image", "inspect", "--format", "{{json .RepoDigests}}", f"{IMAGE}:{commit}"))
    return next(name for name in digests if name.startswith(f"{IMAGE}@sha256:"))


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("build", type=int)
    parser.add_argument("commit")
    parser.add_argument("image")
    parser.add_argument("bundle", type=Path)
    args = parser.parse_args()
    if published(args.build, args.commit):
        print(f"Build {args.build} is already published.")
        return
    publish(args.build, args.commit, push(args.commit, args.image), args.bundle)
    print(f"Published build {args.build}.")


if __name__ == "__main__":
    main()
