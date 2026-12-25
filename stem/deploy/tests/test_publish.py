"""Publishes to a stand-in for GitHub and the registry."""

import json
import re
import subprocess
import sys
from pathlib import Path

import pytest

from deploy import publish as p
from deploy.release import IMAGE, REPOSITORY, select

COMMIT = "a" * 40
WORKFLOW = (Path(__file__).parents[3] / ".github/workflows/stem.yml").read_text(encoding="utf-8")


class GitHub:
    def __init__(self):
        self.releases, self.calls, self.damage, self.fail = {}, [], False, None

    def __call__(self, *command):
        self.calls.append(command)
        if command[0] == "docker":
            if command[1:3] == ("image", "inspect"):
                return json.dumps(["other/name@sha256:" + "e" * 64, f"{IMAGE}@sha256:" + "d" * 64])
            return ""
        assert command[:2] == ("gh", "release") and command[-2:] == ("--repo", REPOSITORY)
        action, *args = command[2:-2]
        if action == self.fail:
            raise subprocess.CalledProcessError(1, "gh")
        if action == "list":
            return json.dumps([dict(tagName=tag, isDraft=row["draft"]) for tag, row in self.releases.items()])
        tag = args[0]
        if action == "create":
            files = {Path(name).name: Path(name).read_bytes() for name in args[-2:]}
            assert "--draft" in args and tag not in self.releases
            self.releases[tag] = dict(draft=True, commit=args[args.index("--target") + 1], files=files)
        elif action == "download":
            folder = Path(args[args.index("--dir") + 1])
            folder.mkdir(exist_ok=True)
            wanted = args[args.index("--pattern") + 1] if "--pattern" in args else None
            for name, data in self.releases[tag]["files"].items():
                if wanted in (None, name):
                    (folder / name).write_bytes(data[:-1] if self.damage else data)
        elif action == "delete":
            assert self.releases.pop(tag)["draft"], "a published build must stay"
        elif action == "edit":
            assert args[1:] == ["--draft=false"]
            self.releases[tag]["draft"] = False
        return ""

    def seen(self, installed=0):
        """What the machines would pick."""
        return select([dict(
            repository=REPOSITORY, tag_name=tag, target_commitish=row["commit"], draft=row["draft"],
            prerelease=False, assets=[dict(name=name, state="uploaded") for name in row["files"]],
            manifest=json.loads(row["files"]["release.json"]),
        ) for tag, row in self.releases.items()], installed)


@pytest.fixture
def github(monkeypatch, tmp_path):
    fake = GitHub()
    monkeypatch.setattr(p, "_run", fake)
    bundle = tmp_path / "some.zip"
    bundle.write_bytes(b"bundle")

    def run(build=12, commit=COMMIT):
        monkeypatch.setattr(sys, "argv", ["publish", str(build), commit, "local", str(bundle)])
        p.main()

    fake.run = run
    return fake


def test_machines_accept_what_is_published(github):
    github.run()
    found = github.seen()
    assert (found.build, found.commit, found.image) == (12, COMMIT, f"{IMAGE}@sha256:" + "d" * 64)
    assert github.seen(12) is None


@pytest.mark.parametrize("trouble", ["download", "edit", "damage"])
def test_half_a_release_stays_hidden_and_can_be_repeated(github, trouble):
    if trouble == "damage":
        github.damage = True
    else:
        github.fail = trouble
    with pytest.raises((RuntimeError, subprocess.CalledProcessError)):
        github.run()
    assert github.seen() is None
    github.damage, github.fail = False, None
    github.run()
    assert github.seen().build == 12


def test_repeating_a_finished_run_changes_nothing(github):
    github.run()
    before = json.dumps(github.releases, default=str)
    github.calls.clear()
    github.run()
    assert json.dumps(github.releases, default=str) == before
    assert not [call for call in github.calls if call[0] == "docker"]
    with pytest.raises(RuntimeError, match="another commit"):
        github.run(commit="b" * 40)


def test_older_build_finishing_late_is_not_picked(github):
    github.run(13, "b" * 40)
    github.run(12)
    assert github.seen().build == 13


def test_only_the_last_job_can_publish_and_it_waits_for_all_others():
    jobs = dict(re.findall(r"^  (\w+):\n((?:    .*\n|\n)+)", WORKFLOW.split("\njobs:\n")[1], re.M))
    needed = set(re.search(r"needs: \[(.*)\]", jobs["publish"])[1].split(", "))
    assert needed == set(jobs) - {"publish", "image"}
    assert [name for name, body in jobs.items() if "contents: write" in body] == ["publish"]
    assert "refs/heads/master" in re.search(r"^    if: (.*)$", jobs["publish"], re.M)[1]
    assert re.search(r"^permissions:\n  contents: read\n", WORKFLOW, re.M)
    assert all(re.fullmatch(r"[\w./-]+@[0-9a-f]{40} # v\S+", use) for use in re.findall(r"uses: (.*)", WORKFLOW))


def test_only_stem_changes_run_it_and_builds_continue_above_the_old_ones():
    triggers = WORKFLOW.split("\njobs:\n")[0]
    assert triggers.count('"stem/**"') == 2  # push and pull_request
    assert "branches: [master]" in triggers
    assert "pull_request_target" not in WORKFLOW
    assert "refs/heads/main" not in WORKFLOW
    assert "$((GITHUB_RUN_NUMBER + 100))" in WORKFLOW
