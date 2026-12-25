"""One release as it is shipped: the worker from the bundle delivers a song to the NAS image. Only the AI is a stand-in."""

import hashlib
import json
import os
import re
import subprocess
import sys
import time
import urllib.request
from pathlib import Path
from uuid import uuid4

import numpy as np
import pytest
import soundfile as sf

from deploy.package import package
from deploy.publish import describe
from deploy.release import IMAGE, extract
from deploy.tests.test_image import ROOT, docker, image  # noqa: F401


@pytest.fixture
def staged(tmp_path):
    """The bundle, unpacked the way the PC does it."""
    supplied = os.getenv("STEMAPP_TEST_BUNDLE")
    bundle = Path(supplied) if supplied else tmp_path / "worker.zip"
    if not supplied:
        package(bundle)
    commit = subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=ROOT, text=True).strip()
    release = describe(12, commit, f"{IMAGE}@sha256:" + hashlib.sha256().hexdigest(), bundle)
    extract(bundle, tmp_path / "stage", release)
    return release, tmp_path / "stage"


def test_bundled_worker_delivers_to_packaged_nas(image, staged, tmp_path):  # noqa: F811
    release, stage = staged
    name = "stem-pair-" + uuid4().hex
    for folder in ("data", "control", "work"):
        (tmp_path / folder).mkdir()
        (tmp_path / folder).chmod(0o777)
    (tmp_path / "control/coordinator").write_text("blue")
    options = ["-v", f"{tmp_path / 'data'}:/data", "-v", f"{tmp_path / 'control'}:/control:ro", "--read-only",
               "--tmpfs", "/tmp:size=16m", "--cap-drop", "ALL", "-m", "512m", "-e", "SLOT=blue", "-e", "BUILD=12",
               "-e", "STEMAPP_ADDRESS=http://localhost"]
    docker("run", "--rm", *options, image, "python", "-m", "stemapp.nas.deployment", "migrate")
    worker = None
    try:
        docker("run", "-d", "--name", name, "-p", "127.0.0.1::8420", *options, image)
        address = "http://" + docker("port", name, "8420/tcp").splitlines()[0]
        cookie = ""

        def ask(path, body=None, kind="application/json"):
            nonlocal cookie
            data = json.dumps(body).encode() if isinstance(body, dict) else body
            request = urllib.request.Request(address + path, data, {"Content-Type": kind, "Cookie": cookie})
            with urllib.request.urlopen(request, timeout=10) as answer:
                # The cookie is only for https, so it has to be handed over by hand here.
                cookie = "; ".join(c.split(";")[0] for c in answer.headers.get_all("Set-Cookie", [])) or cookie
                return answer.read()

        def wait_for(check, seconds):
            deadline = time.monotonic() + seconds
            while True:
                try:
                    if found := check():
                        return found
                except OSError:
                    pass
                assert worker is None or worker.poll() is None, (tmp_path / "worker.log").read_text()
                assert time.monotonic() < deadline, docker("logs", name)
                time.sleep(0.5)

        wait_for(lambda: ask("/api/health"), 30)
        logs = subprocess.run(["docker", "logs", name], capture_output=True, text=True, check=True)
        code = re.search(r"with this code: (\S+)", logs.stdout + logs.stderr)[1]
        ask("/api/setup", {"code": code, "name": "Olive", "password": "correct horse"})
        key = docker("exec", name, "python", "-m", "stemapp.nas", "new-worker-key")

        env = dict(os.environ, PYTHONPATH=os.pathsep.join(map(str, (stage / "server", ROOT / "server/tests"))),
                   STEMAPP_NAS=address, STEMAPP_WORKER_KEY=key, STEMAPP_WORK=str(tmp_path / "work"))
        origin = [sys.executable, "-c", "import stemapp.worker; print(stemapp.worker.__file__)"]
        assert Path(subprocess.check_output(origin, env=env, text=True).strip()).is_relative_to(stage)
        subprocess.run([sys.executable, "-m", "stemapp.worker", "--protocol", *map(str, release.protocol)],
                       env=env, check=True, timeout=60)

        tone = (3000 * np.sin(np.arange(7 * 44100) / 20)).astype(np.int16)
        sf.write(tmp_path / "tone.wav", np.column_stack((tone, tone)), 44100)
        form = (b'--x\r\nContent-Disposition: form-data; name="file"; filename="Band - Tone.wav"\r\n\r\n'
                + (tmp_path / "tone.wav").read_bytes() + b"\r\n--x--\r\n")
        song = json.loads(ask("/api/songs", form, "multipart/form-data; boundary=x"))["id"]
        with (tmp_path / "worker.log").open("w") as log:
            worker = subprocess.Popen(
                [sys.executable, str(ROOT / "server/tests/run_worker.py"), address, str(tmp_path / "work/songs"), key],
                env=env, stdout=log, stderr=log)
            ready = wait_for(lambda: (found := json.loads(ask(f"/api/songs/{song}"))["song"])["status"] in ("ready", "failed")
                             and found, 90)
        assert (ready["status"], ready["error"], ready["frames"]) == ("ready", None, 7 * 44100)
        assert ask(f"/api/songs/{song}/small/vocals/0001.m4a")
        assert ask(f"/api/songs/{song}/parts/drums/0000.flac")[:4] == b"fLaC"
    finally:
        if worker:
            worker.kill()
            worker.wait()
        docker("rm", "-f", name)
