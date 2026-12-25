"""Installs the bundle with all its packages, exactly as the PC does. Needs several GB, so only on request."""

import os
import shutil
import subprocess
import sys
from pathlib import Path

import pytest

from deploy.publish import describe
from deploy.release import IMAGE
from deploy.windows import launcher as win

BUNDLE = os.getenv("STEMAPP_TEST_BUNDLE")


@pytest.mark.skipif(sys.platform != "win32" or not BUNDLE, reason="Needs Windows and STEMAPP_TEST_BUNDLE")
def test_bundle_installs_and_starts(tmp_path, monkeypatch):
    commit = subprocess.check_output(["git", "rev-parse", "HEAD"], text=True).strip()
    release = describe(12, commit, f"{IMAGE}@sha256:" + "0" * 64, Path(BUNDLE))
    monkeypatch.setenv("STEMAPP_WORK", str(tmp_path))
    monkeypatch.setattr(win.download, "bundle", lambda _, target: shutil.copyfile(BUNDLE, target))
    if cache := os.getenv("UV_CACHE_DIR"):  # the packages were just downloaded for the other tests
        run = subprocess.run
        monkeypatch.setattr(win.subprocess, "run", lambda *args, env=None, **more: run(
            *args, env=env and dict(env, UV_CACHE_DIR=cache), **more))
    stage = win.stage(release)
    python = win.command(12)[0]
    code = ("import torch, stemapp.worker.loop as loop; from audio_separator.separator import Separator; "
            "from beat_this.inference import Audio2Beats, split_piece; print(torch.version.cuda, loop.__file__)")
    cuda, _, where = subprocess.check_output([python, "-I", "-c", code], text=True, cwd=stage).strip().partition(" ")
    assert cuda != "None" and Path(where).is_relative_to(stage)
    subprocess.run([*win.command(12), "--help"], check=True, cwd=stage, stdout=subprocess.DEVNULL)
