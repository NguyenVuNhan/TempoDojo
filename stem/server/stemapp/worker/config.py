"""Where the worker finds the NAS, its key and the models."""

import os
from dataclasses import dataclass
from pathlib import Path


@dataclass(frozen=True)
class Settings:
    nas: str
    key: str | None
    key_file: Path
    models_dir: Path
    work_dir: Path
    cookies_file: Path | None = None


def load_settings() -> Settings:
    env = os.environ
    home = Path(env.get("STEMAPP_WORK") or Path(env.get("LOCALAPPDATA", Path.home())) / "stemapp-worker")
    raw_cookies = (env.get("STEMAPP_YTDLP_COOKIES") or "").strip()
    return Settings(
        nas=env.get("STEMAPP_NAS", "http://localhost:8420").rstrip("/"),
        key=env.get("STEMAPP_WORKER_KEY") or None,
        key_file=Path(env.get("STEMAPP_WORKER_KEY_FILE") or home / "key.txt"),
        models_dir=Path(env.get("STEMAPP_MODELS") or r"E:\stem-ai-library\models"),
        work_dir=home / "songs",
        cookies_file=Path(raw_cookies) if raw_cookies else None,
    )
