"""Installs and tracks the separate environments and model files for section finders.

Before TempoDojo is sold, shows adverts or charges for codes, SongFormer must go or MuQ needs a
licence. This also goes for anything trained from it.
"""

from __future__ import annotations

import errno
import hashlib
import json
import logging
import os
import shutil
import signal
import subprocess
import sys
import threading
import urllib.request
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Literal

from stemapp.shared import PARTS
from stemapp.worker.children import OWN_GROUP

logger = logging.getLogger(__name__)

MIN_FREE_BYTES = 20 * 1024**3
DISK_RETRY_WAIT = 24 * 3600
ERROR_RETRY_WAIT = 3600
_DOWNLOAD_TIMEOUT = 4
_DOWNLOAD_CHUNK = 256 * 1024
_MAX_STDERR_TAIL = 65536
_READY_FILE = "ready.json"

_HERE = Path(__file__).resolve()
SECTIONS_DIR = next(
    (parent / "sections" for parent in _HERE.parents[2:4] if (parent / "sections").is_dir()),
    _HERE.parents[2] / "sections",
)
UV_COMMAND: tuple[str, ...] = ("uv",)


@dataclass(frozen=True)
class ModelFile:
    url: str
    path: str
    size: int
    sha256: str
    licence: str


@dataclass(frozen=True)
class Finder:
    model: str
    version: str
    program: str
    project: str
    files: tuple[ModelFile, ...]
    device: Literal["cuda", "cpu"] = "cuda"
    parts: tuple[str, ...] = PARTS


def _hf(repo: str, rev: str, filename: str, path: str, size: int, sha256: str, licence: str) -> ModelFile:
    return ModelFile(
        url=f"https://huggingface.co/{repo}/resolve/{rev}/{filename}",
        path=path,
        size=size,
        sha256=sha256,
        licence=licence,
    )


def _gh(repo: str, rev: str, src: str, path: str, size: int, sha256: str, licence: str) -> ModelFile:
    return ModelFile(
        url=f"https://raw.githubusercontent.com/{repo}/{rev}/{src}",
        path=path,
        size=size,
        sha256=sha256,
        licence=licence,
    )


_MUQ_REV = "0562a57814f6f8bbd9fdea0a25921a2fce1a841a"
_MUSICFM_WEIGHTS_REV = "4513b38bc25ad1d227b1980819b9691ba97f4d87"
_SONGFORMER_WEIGHTS_REV = "a75880ed1b7375ac71860ec6c4fc9c899cf99515"
_W2V2_REV = "6b36ef01c6443c67ae7ed0822876d091ab50e4aa"
_SONGFORMER_CODE_REV = "139b2aa3b14bd1c6d961d0994e9fc975f1ef7fd5"
_MUSICFM_CODE_REV = "b83ebedb401bcef639b26b05c0c8bee1dc2dfe71"
_ALLINONE_REV = "379e5fd010b3fdd0ee8381ff8cbcfa51d70b5c19"
_ADTOF_REV = "d0e809bb1c1b6fe8a4a00c576852117a0636ab5a"

_ALLINONE_SNAP = f"hub/models--taejunkim--allinone/snapshots/{_ALLINONE_REV}"

# Before TempoDojo is sold, shows adverts or charges for codes, SongFormer must go or MuQ needs a
# licence. This also goes for anything trained from it.
FINDERS: tuple[Finder, ...] = (
    Finder(
        model="songformer",
        version="139b2aa-half-420",
        program="find_songformer.py",
        project="songformer",
        files=(
            _hf(
                "OpenMuQ/MuQ-large-msd-iter", _MUQ_REV, "config.json",
                "MuQ-large-msd-iter/config.json",
                3133, "237335ee27d8fb951ce778701a12a79e06c51ae636dd786f97e45f51ce532543", "CC BY-NC 4.0",
            ),
            _hf(
                "OpenMuQ/MuQ-large-msd-iter", _MUQ_REV, "model.safetensors",
                "MuQ-large-msd-iter/model.safetensors",
                1333825096, "273febab2be02872c37d2c37e48a9d6c52c1c9392f3eeeabd498efa281ccb7a6", "CC BY-NC 4.0",
            ),
            _hf(
                "minzwon/MusicFM", _MUSICFM_WEIGHTS_REV, "msd_stats.json",
                "MusicFM/msd_stats.json",
                2277, "c36c61ab10ca4d2e7fdfefc3fcc15205316bec276a06a47baa3641a62c546f22", "MIT",
            ),
            _hf(
                "minzwon/MusicFM", _MUSICFM_WEIGHTS_REV, "pretrained_msd.pt",
                "MusicFM/pretrained_msd.pt",
                1316802088, "218b483a0256ddef736267425fabb166fd97008983696bb9270def464b47bded", "MIT",
            ),
            _hf(
                "ASLP-lab/SongFormer", _SONGFORMER_WEIGHTS_REV, "SongFormer.safetensors",
                "SongFormer.safetensors",
                104468437, "87f17bfbed37014c6af4314abd9eb6971a94e3a95e9fc70f9e5ee33bdacb487b", "CC BY 4.0",
            ),
            _hf(
                "facebook/wav2vec2-conformer-rope-large-960h-ft", _W2V2_REV, "config.json",
                "facebook/wav2vec2-conformer-rope-large-960h-ft/config.json",
                2239, "7a63cb5706c9a37483f1973a3c226d54eb504ce15cf62cb52637019540c8a75d", "Apache-2.0",
            ),
            _gh(
                "ASLP-lab/SongFormer", _SONGFORMER_CODE_REV, "src/SongFormer/configs/SongFormer.yaml",
                "SongFormer/src/SongFormer/configs/SongFormer.yaml",
                6177, "8fbebf21d582b27eaa6fcf6cf2139144a90f4ac1db8d04ba217bb264ccb7dc78", "CC BY 4.0",
            ),
            _gh(
                "ASLP-lab/SongFormer", _SONGFORMER_CODE_REV, "src/SongFormer/dataset/custom_types.py",
                "SongFormer/src/SongFormer/dataset/custom_types.py",
                358, "93510ccd1b7d4b7ab06f9a15ff04dac557d7aab9b5a36d68fb5881a7e04844c3", "CC BY 4.0",
            ),
            _gh(
                "ASLP-lab/SongFormer", _SONGFORMER_CODE_REV, "src/SongFormer/dataset/label2id.py",
                "SongFormer/src/SongFormer/dataset/label2id.py",
                3341, "beae7c16d5878c42772be06fc1ac307d8d55b56ce7aa395864b2263d9c5b6e83", "CC BY 4.0",
            ),
            _gh(
                "ASLP-lab/SongFormer", _SONGFORMER_CODE_REV, "src/SongFormer/models/SongFormer.py",
                "SongFormer/src/SongFormer/models/SongFormer.py",
                18514, "2b5c0dc08122259682becb97d7c695cd62bac9a1b88d4080f7b7a4b0ed8c4207", "CC BY 4.0",
            ),
            _gh(
                "ASLP-lab/SongFormer", _SONGFORMER_CODE_REV, "src/SongFormer/postprocessing/functional.py",
                "SongFormer/src/SongFormer/postprocessing/functional.py",
                2567, "0bafe5406ee38fefabdf4537c5c0572331e717e950bf05c4ee3d9c6a5be6b898", "CC BY 4.0",
            ),
            _gh(
                "ASLP-lab/SongFormer", _SONGFORMER_CODE_REV, "src/SongFormer/postprocessing/helpers.py",
                "SongFormer/src/SongFormer/postprocessing/helpers.py",
                3732, "06f970fdcf42e02b4ae9395a69a5a902ec96ecc2aaa38a949ecc34517984ffbb", "CC BY 4.0",
            ),
            _gh(
                "minzwon/musicfm", _MUSICFM_CODE_REV, "model/__init__.py",
                "SongFormer/src/third_party/musicfm/model/__init__.py",
                2, "75a11da44c802486bc6f65640aa48a730f0f684c5c07a42ba3cd1735eb3fb070", "MIT",
            ),
            _gh(
                "minzwon/musicfm", _MUSICFM_CODE_REV, "model/musicfm_25hz.py",
                "SongFormer/src/third_party/musicfm/model/musicfm_25hz.py",
                8605, "9645e51938e7a73689a0792ecb15ee957e0723582c8f040949eadd25036ec804", "MIT",
            ),
            _gh(
                "minzwon/musicfm", _MUSICFM_CODE_REV, "modules/__init__.py",
                "SongFormer/src/third_party/musicfm/modules/__init__.py",
                2, "75a11da44c802486bc6f65640aa48a730f0f684c5c07a42ba3cd1735eb3fb070", "MIT",
            ),
            _gh(
                "minzwon/musicfm", _MUSICFM_CODE_REV, "modules/conv.py",
                "SongFormer/src/third_party/musicfm/modules/conv.py",
                3154, "585705a6450db374e8c411034e846491f7f48d4ed0516fbf8d3b84855ef0d7d1", "MIT",
            ),
            _gh(
                "minzwon/musicfm", _MUSICFM_CODE_REV, "modules/features.py",
                "SongFormer/src/third_party/musicfm/modules/features.py",
                1869, "aa8e99711f4a4eab522ff89fe86fc27e281e373ed0ae416743736da229f171da", "MIT",
            ),
            _gh(
                "minzwon/musicfm", _MUSICFM_CODE_REV, "modules/random_quantizer.py",
                "SongFormer/src/third_party/musicfm/modules/random_quantizer.py",
                3055, "2ffae390fbf7fefa8a62000ba0490af92ecc001d3b5715fb98f7a1e1578c2aa2", "MIT",
            ),
        ),
    ),
    Finder(
        model="allinone",
        version="3.1.0-harmonix-379e5fd",
        program="find_allinone.py",
        project="allinone",
        files=(
            _hf(
                "taejunkim/allinone", _ALLINONE_REV, "harmonix-fold0-0vra4ys2.pth",
                f"{_ALLINONE_SNAP}/harmonix-fold0-0vra4ys2.pth",
                1400571, "0db596dfb0995f41d62f6267d76a9d54c046f1649bd35e1dbeca0c5f9a7b8acd", "MIT",
            ),
            _hf(
                "taejunkim/allinone", _ALLINONE_REV, "harmonix-fold1-3ozjhtsj.pth",
                f"{_ALLINONE_SNAP}/harmonix-fold1-3ozjhtsj.pth",
                1400571, "607b4864eaabccd4f6951410d5ea6676666ad1cfa6ce2e18bc99f3824b77c3b7", "MIT",
            ),
            _hf(
                "taejunkim/allinone", _ALLINONE_REV, "harmonix-fold2-gmgo0nsy.pth",
                f"{_ALLINONE_SNAP}/harmonix-fold2-gmgo0nsy.pth",
                1400571, "67c28ec7ca612d365e5fcb152f6530eb53e34c4303940afb30fd17a295c958a4", "MIT",
            ),
            _hf(
                "taejunkim/allinone", _ALLINONE_REV, "harmonix-fold3-i92b7m8p.pth",
                f"{_ALLINONE_SNAP}/harmonix-fold3-i92b7m8p.pth",
                1400571, "446d05672b2669cdb7d9b8bbbc228a4f3592484335a7995cca89a744e3950ddc", "MIT",
            ),
            _hf(
                "taejunkim/allinone", _ALLINONE_REV, "harmonix-fold4-1bql5qo0.pth",
                f"{_ALLINONE_SNAP}/harmonix-fold4-1bql5qo0.pth",
                1400571, "96327222ab9b33c005388b788ba602f529aa03cc4dde1c859c011f1004490493", "MIT",
            ),
            _hf(
                "taejunkim/allinone", _ALLINONE_REV, "harmonix-fold5-x4z5zeef.pth",
                f"{_ALLINONE_SNAP}/harmonix-fold5-x4z5zeef.pth",
                1400571, "c87f162a1090290bcbb863688746784919cf912c56744fb3d81a1a7dba3b114e", "MIT",
            ),
            _hf(
                "taejunkim/allinone", _ALLINONE_REV, "harmonix-fold6-x7t226rq.pth",
                f"{_ALLINONE_SNAP}/harmonix-fold6-x7t226rq.pth",
                1400571, "13e7e639bf30fcd3fa049ad863088773a4e57b06d7c68581385b3ef625c60688", "MIT",
            ),
            _hf(
                "taejunkim/allinone", _ALLINONE_REV, "harmonix-fold7-qwwskhg6.pth",
                f"{_ALLINONE_SNAP}/harmonix-fold7-qwwskhg6.pth",
                1400571, "b888b7fba95efa3d5a37ca013fe7efe2741621ea9ca335e6b2723e4fd0fade57", "MIT",
            ),
        ),
    ),
    # Before TempoDojo is sold, shows adverts or charges for codes, ADTOF must be replaced and its
    # drafts deleted.
    Finder(
        model="hits.adtof",
        version="d0e809b-1",
        program="find_hits.py",
        project="",
        device="cpu",
        parts=PARTS,
        files=(
            _hf(
                "thebluescreen/adtof-drums-onnx",
                _ADTOF_REV,
                "adtof_frame_rnn.onnx",
                "adtof.onnx",
                2171762,
                "189ca3c2bc7339a5f0fdc0bb11069d4bcc4fafabd142e945228c368c379b6227",
                "CC BY-NC-SA 4.0",
            ),
        ),
    ),
)

_CHECK_IMPORTS: dict[str, tuple[str, ...]] = {
    "songformer": (
        "torch",
        "torchaudio",
        "numpy",
        "scipy",
        "soundfile",
        "librosa",
        "muq",
        "transformers",
        "x_transformers",
        "ema_pytorch",
        "omegaconf",
        "safetensors",
        "einops",
    ),
    "allinone": (
        "torch",
        "torchaudio",
        "numpy",
        "soundfile",
        "allin1_infer",
        "huggingface_hub",
        "omegaconf",
    ),
}


class _Stopped(Exception):
    pass


def finder_for(model: str) -> Finder | None:
    for finder in FINDERS:
        if finder.model == model:
            return finder
    return None


def _finder_for(model: str) -> Finder:
    finder = finder_for(model)
    if finder is None:
        raise KeyError(model)
    return finder


def _project_dir(finder: Finder) -> Path | None:
    if not finder.project or not SECTIONS_DIR.is_dir():
        return None
    project = SECTIONS_DIR / finder.project
    if not (project / "uv.lock").is_file():
        return None
    return project


def _lock_sha256(project: Path) -> str:
    return hashlib.sha256((project / "uv.lock").read_bytes()).hexdigest()


def _python(env_dir: Path) -> Path:
    if sys.platform == "win32":
        return env_dir / "Scripts" / "python.exe"
    return env_dir / "bin" / "python"


def _models_dir(home: Path, finder: Finder) -> Path:
    return home / "models" / f"{finder.model}-{finder.version}"


def _fs_path(path: Path) -> Path:
    """Use the Windows extended-length prefix so deep Hugging Face cache paths work in tests."""
    if sys.platform != "win32":
        return path
    raw = os.path.abspath(path)
    if raw.startswith("\\\\?\\") or len(raw) < 240:
        return path
    if raw.startswith("\\\\"):
        return Path("\\\\?\\UNC\\" + raw[2:])
    return Path("\\\\?\\" + raw)


def _read_json(path: Path) -> dict[str, Any] | None:
    try:
        data = json.loads(_fs_path(path).read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None
    return data if isinstance(data, dict) else None


def _save_json(path: Path, value: Any) -> None:
    target = _fs_path(path)
    fresh = _fs_path(path.with_name(f"{path.name}.new"))
    with fresh.open("w", encoding="utf-8") as file:
        json.dump(value, file)
        file.flush()
        os.fsync(file.fileno())
    fresh.replace(target)


def _write_text_atomic(path: Path, text: str) -> None:
    target = _fs_path(path)
    _fs_path(path.parent).mkdir(parents=True, exist_ok=True)
    fresh = _fs_path(path.with_name(f"{path.name}.new"))
    with fresh.open("w", encoding="utf-8", newline="") as file:
        file.write(text)
        file.flush()
        os.fsync(file.fileno())
    fresh.replace(target)


def _env_is_ready(env_dir: Path, finder: Finder, expected_lock: str | None = None) -> bool:
    info = _read_json(env_dir / _READY_FILE)
    if info is None or info.get("model") != finder.model:
        return False
    if expected_lock is not None and info.get("lock") != expected_lock:
        return False
    return _python(env_dir).is_file()


def _hub_refs(finder: Finder) -> dict[Path, str]:
    """Hugging Face Hub offline cache expects refs/main to name the snapshot commit."""
    refs: dict[Path, str] = {}
    for mf in finder.files:
        parts = Path(mf.path).parts
        if len(parts) >= 5 and parts[0] == "hub" and parts[2] == "snapshots":
            refs[Path(parts[0]) / parts[1] / "refs" / "main"] = parts[3]
    return refs


def _models_are_ready(home: Path, finder: Finder) -> bool:
    folder = _models_dir(home, finder)
    info = _read_json(folder / _READY_FILE)
    expected = {mf.path: mf.sha256 for mf in finder.files}
    if info is None or info.get("model") != finder.model or info.get("version") != finder.version:
        return False
    if info.get("files") != expected:
        return False
    if not all(_fs_path(folder / mf.path).is_file() for mf in finder.files):
        return False
    for rel_ref, rev in _hub_refs(finder).items():
        try:
            if _fs_path(folder / rel_ref).read_text(encoding="utf-8") != rev:
                return False
        except OSError:
            return False
    return True


def _active_env(home: Path, finder: Finder) -> Path | None:
    project = _project_dir(finder)
    if project is None:
        return None
    lock_hash = _lock_sha256(project)
    envs = home / "envs"
    target = envs / f"{finder.model}-{lock_hash[:12]}"
    if _env_is_ready(target, finder, expected_lock=lock_hash):
        return target
    if not envs.is_dir():
        return None
    # Keep serving an older ready environment while a new lock file is being installed.
    candidates: list[tuple[float, Path]] = []
    prefix = f"{finder.model}-"
    for entry in envs.iterdir():
        if entry.is_dir() and entry.name.startswith(prefix) and _env_is_ready(entry, finder):
            try:
                mtime = (entry / _READY_FILE).stat().st_mtime
            except OSError:
                continue
            candidates.append((mtime, entry))
    if not candidates:
        return None
    candidates.sort(key=lambda item: item[0], reverse=True)
    return candidates[0][1]


def ready(home: Path) -> dict[str, str]:
    available: dict[str, str] = {}
    for finder in FINDERS:
        if not _models_are_ready(home, finder):
            continue
        if finder.project and _active_env(home, finder) is None:
            continue
        available[finder.model] = finder.version
    return available


def command(home: Path, model: str) -> list[str]:
    finder = _finder_for(model)
    if not finder.project:
        return [sys.executable, str(_HERE.parent / finder.program)]
    env_dir = _active_env(home, finder)
    if env_dir is None:
        raise FileNotFoundError(f"{model} environment is not ready")
    return [str(_python(env_dir)), str(_HERE.parent / finder.program)]


def _free_bytes(path: Path) -> int:
    probe = path
    while not probe.exists() and probe != probe.parent:
        probe = probe.parent
    return shutil.disk_usage(probe).free


def _kill_process(proc: subprocess.Popen[bytes]) -> None:
    if proc.poll() is not None:
        return
    if sys.platform != "win32":
        try:
            os.killpg(proc.pid, signal.SIGTERM)
        except ProcessLookupError:
            return
        try:
            proc.wait(timeout=2.0)
            return
        except subprocess.TimeoutExpired:
            try:
                os.killpg(proc.pid, signal.SIGKILL)
            except ProcessLookupError:
                return
    else:
        try:
            proc.kill()
        except OSError:
            return
    try:
        proc.wait(timeout=2.0)
    except subprocess.TimeoutExpired:
        pass


def _run_process(cmd: list[str], cwd: Path, env: dict[str, str], stop: threading.Event) -> None:
    if stop.is_set():
        raise _Stopped
    proc = subprocess.Popen(
        cmd,
        cwd=cwd,
        env=env,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.PIPE,
        **OWN_GROUP,
    )
    stderr_chunks: list[bytes] = []
    tail_size = 0

    def drain() -> None:
        nonlocal tail_size
        assert proc.stderr is not None
        try:
            while chunk := proc.stderr.read(4096):
                stderr_chunks.append(chunk)
                tail_size += len(chunk)
                while tail_size > _MAX_STDERR_TAIL and len(stderr_chunks) > 1:
                    tail_size -= len(stderr_chunks.pop(0))
        finally:
            proc.stderr.close()

    reader = threading.Thread(target=drain, daemon=True)
    reader.start()
    try:
        while proc.poll() is None:
            if stop.wait(0.05):
                _kill_process(proc)
                raise _Stopped
        reader.join(timeout=1.0)
    except _Stopped:
        reader.join(timeout=1.0)
        raise
    except BaseException:
        _kill_process(proc)
        reader.join(timeout=1.0)
        raise

    if stop.is_set():
        raise _Stopped
    if proc.returncode != 0:
        detail = b"".join(stderr_chunks).decode("utf-8", errors="replace").strip()
        raise RuntimeError(f"Command {cmd[0]} failed with exit code {proc.returncode}: {detail}")


def _uv_prefix() -> list[str]:
    if UV_COMMAND == ("uv",):
        uv = shutil.which("uv")
        if uv is None:
            raise RuntimeError("uv isn't installed")
        return [uv]
    return list(UV_COMMAND)


def _prune_older(parent: Path, prefix: str, keep: str) -> None:
    if not parent.is_dir():
        return
    for entry in parent.iterdir():
        if entry.is_dir() and entry.name.startswith(prefix) and entry.name != keep:
            shutil.rmtree(_fs_path(entry), ignore_errors=True)


def _install_env(home: Path, finder: Finder, project: Path, stop: threading.Event) -> None:
    lock_hash = _lock_sha256(project)
    env_dir = home / "envs" / f"{finder.model}-{lock_hash[:12]}"
    if _env_is_ready(env_dir, finder, expected_lock=lock_hash):
        _prune_older(home / "envs", f"{finder.model}-", env_dir.name)
        return

    shutil.rmtree(env_dir, ignore_errors=True)
    (home / "envs").mkdir(parents=True, exist_ok=True)
    (home / "cache").mkdir(parents=True, exist_ok=True)

    uv_env = {
        **os.environ,
        "UV_PROJECT_ENVIRONMENT": str(env_dir),
        "UV_CACHE_DIR": str(home / "cache"),
        "UV_LINK_MODE": "hardlink",
        "UV_NO_CACHE": "0",
        "CUDA_VISIBLE_DEVICES": "",
    }
    try:
        _run_process([*_uv_prefix(), "sync", "--frozen", "--no-dev"], project, uv_env, stop)
        imports = _CHECK_IMPORTS.get(finder.model, ())
        if imports:
            check_env = {
                **os.environ,
                "CUDA_VISIBLE_DEVICES": "",
                "HF_HUB_OFFLINE": "1",
                "TRANSFORMERS_OFFLINE": "1",
            }
            _run_process([str(_python(env_dir)), "-c", f"import {', '.join(imports)}"], project, check_env, stop)
        _save_json(env_dir / _READY_FILE, {"model": finder.model, "lock": lock_hash})
    except BaseException:
        shutil.rmtree(env_dir, ignore_errors=True)
        raise

    _prune_older(home / "envs", f"{finder.model}-", env_dir.name)
    logger.info("Environment ready for %s (%s)", finder.model, lock_hash[:12])


def _file_matches(path: Path, size: int, sha256: str, stop: threading.Event) -> bool:
    fs = _fs_path(path)
    try:
        if fs.stat().st_size != size:
            return False
    except OSError:
        return False
    digest = hashlib.sha256()
    with fs.open("rb") as file:
        while chunk := file.read(_DOWNLOAD_CHUNK):
            if stop.is_set():
                raise _Stopped
            digest.update(chunk)
    return digest.hexdigest() == sha256.lower()


def _download_file(mf: ModelFile, target: Path, stop: threading.Event) -> None:
    if stop.is_set():
        raise _Stopped
    fs_target = _fs_path(target)
    _fs_path(target.parent).mkdir(parents=True, exist_ok=True)
    part = _fs_path(target.with_name(f".{target.name}.part"))
    request = urllib.request.Request(mf.url, headers={"User-Agent": "TempoDojo-STEM/1"})
    digest = hashlib.sha256()
    received = 0
    try:
        with urllib.request.urlopen(request, timeout=_DOWNLOAD_TIMEOUT) as response, part.open("wb") as out:
            read_chunk = getattr(response, "read1", response.read)
            while True:
                if stop.is_set():
                    raise _Stopped
                chunk = read_chunk(_DOWNLOAD_CHUNK)
                if not chunk:
                    break
                received += len(chunk)
                if received > mf.size:
                    raise ValueError(f"{mf.path}: larger than expected ({received} > {mf.size})")
                out.write(chunk)
                digest.update(chunk)
            out.flush()
            os.fsync(out.fileno())
        if stop.is_set():
            raise _Stopped
        if received != mf.size:
            raise ValueError(f"{mf.path}: expected {mf.size} bytes, got {received}")
        actual = digest.hexdigest()
        if actual != mf.sha256.lower():
            raise ValueError(f"{mf.path}: expected SHA-256 {mf.sha256}, got {actual}")
        part.replace(fs_target)
    except BaseException:
        part.unlink(missing_ok=True)
        raise


def _install_models(home: Path, finder: Finder, stop: threading.Event) -> None:
    folder = _models_dir(home, finder)
    if _models_are_ready(home, finder):
        _prune_older(home / "models", f"{finder.model}-", folder.name)
        return

    _fs_path(folder).mkdir(parents=True, exist_ok=True)
    for mf in finder.files:
        if stop.is_set():
            raise _Stopped
        target = folder / mf.path
        if _file_matches(target, mf.size, mf.sha256, stop):
            _fs_path(target.with_name(f".{target.name}.part")).unlink(missing_ok=True)
            continue
        _download_file(mf, target, stop)

    for rel_ref, rev in _hub_refs(finder).items():
        _write_text_atomic(folder / rel_ref, rev)

    _save_json(
        folder / _READY_FILE,
        {
            "model": finder.model,
            "version": finder.version,
            "files": {mf.path: mf.sha256 for mf in finder.files},
        },
    )
    _prune_older(home / "models", f"{finder.model}-", folder.name)
    logger.info("Model files ready for %s (%s)", finder.model, finder.version)


def _finder_needs_work(home: Path, finder: Finder) -> bool:
    if not finder.project:
        return not _models_are_ready(home, finder)
    project = _project_dir(finder)
    if project is None:
        return False
    lock_hash = _lock_sha256(project)
    env_dir = home / "envs" / f"{finder.model}-{lock_hash[:12]}"
    return not _env_is_ready(env_dir, finder, expected_lock=lock_hash) or not _models_are_ready(home, finder)


def _needs_work(home: Path) -> bool:
    return any(_finder_needs_work(home, finder) for finder in FINDERS)


def install(home: Path, stop: threading.Event) -> None:
    while not stop.is_set():
        pending = [finder for finder in FINDERS if _finder_needs_work(home, finder)]
        if not pending:
            return

        own_python = [finder for finder in pending if not finder.project]
        env_finders = [finder for finder in pending if finder.project]

        disk_full = False
        low_disk = False
        had_error = False

        # Finders with project="" use the worker's own Python, install no environment and skip the 20 GB check.
        for finder in own_python:
            if stop.is_set():
                return
            try:
                _install_models(home, finder, stop)
            except _Stopped:
                return
            except OSError as error:
                if error.errno == errno.ENOSPC:
                    logger.warning("Section models ran out of disk space. Trying again tomorrow.")
                    disk_full = True
                    break
                logger.warning("Installing %s failed: %s", finder.model, error)
                had_error = True
            except Exception as error:
                logger.warning("Installing %s failed: %s", finder.model, error)
                had_error = True

        if env_finders and not disk_full and not stop.is_set():
            free = _free_bytes(home)
            if free < MIN_FREE_BYTES:
                logger.warning(
                    "Section models need 20 GB of free space; %.1f GB available. Trying again tomorrow.",
                    free / 1024**3,
                )
                low_disk = True
            else:
                for finder in env_finders:
                    if stop.is_set():
                        return
                    project = _project_dir(finder)
                    if project is None:
                        continue
                    try:
                        _install_env(home, finder, project, stop)
                        _install_models(home, finder, stop)
                    except _Stopped:
                        return
                    except OSError as error:
                        if error.errno == errno.ENOSPC:
                            logger.warning("Section models ran out of disk space. Trying again tomorrow.")
                            disk_full = True
                            break
                        logger.warning("Installing %s failed: %s", finder.model, error)
                        had_error = True
                    except Exception as error:
                        logger.warning("Installing %s failed: %s", finder.model, error)
                        had_error = True

        if stop.is_set():
            return
        if disk_full:
            stop.wait(DISK_RETRY_WAIT)
        elif had_error:
            stop.wait(ERROR_RETRY_WAIT)
        elif low_disk:
            stop.wait(DISK_RETRY_WAIT)
        else:
            return
