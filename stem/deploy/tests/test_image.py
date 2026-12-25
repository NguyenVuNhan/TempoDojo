"""Exercise the actual NAS target with disposable host directories and a private network."""

import json
import os
import shutil
import subprocess
from pathlib import Path
from uuid import uuid4

import pytest

ROOT = Path(__file__).resolve().parents[2]


def docker(*args, env=None):
    return subprocess.check_output(["docker", *args], cwd=ROOT, env=env, text=True, timeout=600).strip()


@pytest.fixture(scope="module")
def image():
    if not shutil.which("docker"):
        pytest.skip("Requires Linux Docker")
    if supplied := os.getenv("STEMAPP_TEST_IMAGE"):
        yield supplied
        return
    tag = "stem-test-" + uuid4().hex
    docker("build", "--platform", "linux/amd64", "--target", "nas", "-f", "deploy/Dockerfile", "-t", tag, ".")
    try:
        yield tag
    finally:
        docker("image", "rm", tag)


def test_image_runs_unprivileged_without_ai(image):
    info = json.loads(docker("image", "inspect", image))[0]
    assert (info["Os"], info["Architecture"]) == ("linux", "amd64")
    assert info["Config"]["User"] == "1026:100"
    docker("run", "--rm", "--network", "none", image, "python", "-c", """
from importlib.util import find_spec
import os
assert os.getuid() == 1026
for name in ('torch', 'torchaudio', 'audio_separator', 'onnxruntime', 'beat_this', 'numpy'):
    assert find_spec(name) is None, name
""")


def test_slots_serve_react_and_share_persistent_data(image, tmp_path):
    project = "stem-test-" + uuid4().hex
    data, control = tmp_path / "data", tmp_path / "control"
    data.mkdir()
    data.chmod(0o777)  # Allow the container UID to write in this disposable folder.
    control.mkdir()
    (control / "coordinator").write_text("blue")
    env = dict(os.environ, BLUE_IMAGE=image, GREEN_IMAGE=image, BLUE_BUILD="12", GREEN_BUILD="13",
               STEMAPP_DATA=str(data), STEMAPP_CONTROL=str(control), STEMAPP_ADDRESS="https://example.test",
               STEMAPP_NET=f"172.29.{int(project[-2:], 16)}")

    def compose(*args):
        return docker("compose", "-p", project, "-f", "deploy/compose.yaml", "--profile", "blue",
                      "--profile", "green", *args, env=env)

    try:
        compose("run", "--rm", "--no-deps", "stem-blue", "python", "-m", "stemapp.nas.deployment", "migrate")
        assert (data / "app.db").stat().st_size
        for service, build in (("stem-blue", 12), ("stem-green", 13)):
            compose("up", "--wait", "--wait-timeout", "60", service)
            info = json.loads(docker("inspect", compose("ps", "-q", service)))[0]
            networks = {name.removeprefix(project + "_"): json.loads(docker("network", "inspect", name))[0]["Internal"]
                        for name in info["NetworkSettings"]["Networks"]}
            assert networks == {"inside": True, "internet": False}
            assert info["State"]["Health"]["Status"] == "healthy"
            host = info["HostConfig"]
            assert not host["PortBindings"]
            assert host["ReadonlyRootfs"]
            assert host["Memory"] == 512 * 1024**2
            assert host["RestartPolicy"]["Name"] == "unless-stopped"
            assert "/tmp" in host["Tmpfs"]
            assert not next(m["RW"] for m in info["Mounts"] if m["Destination"] == "/control")
            ready = compose("exec", "-T", service, "python", "-c", r"""
import re
from pathlib import Path
from urllib.request import urlopen
def get(path):
    return urlopen("http://127.0.0.1:8420" + path, timeout=4).read()
html = get("/").decode()
assert '<div id="root">' in html
assert get(re.search(r'src="(/assets/[^"]+\.js)"', html)[1])
Path("/tmp/write-test").touch()
print(get("/internal/ready").decode())
""")
            status = json.loads(ready)
            assert status["build"] == build
            assert status["coordinator"] is (service == "stem-blue")
            if service == "stem-blue":
                compose("exec", "-T", service, "touch", "/data/marker")
                compose("up", "--force-recreate", "--wait", "--wait-timeout", "60", service)
            compose("exec", "-T", service, "test", "-f", "/data/marker")
    finally:
        compose("down")
