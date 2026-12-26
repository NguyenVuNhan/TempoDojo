"""What the NAS service needs to know about its surroundings."""

import os
from dataclasses import dataclass
from pathlib import Path


@dataclass(frozen=True)
class Config:
    data_dir: Path
    # Where people open the app, such as https://name.synology.me
    address: str
    # The reverse proxy, the only one whose word is taken for who is calling. Empty when there is none.
    proxy: str = ""
    host: str = "127.0.0.1"
    port: int = 8420
    # For TempoDojo, see routes_app.py.
    app_port: int = 8422
    web_dir: Path | None = None
    slot: str = ""
    build: int = 0
    control: Path = Path("/control")
    # Without it, everyone at home is the owner and nobody else gets in, see guard.py.
    sign_in: bool = True

    def __post_init__(self):
        if self.slot and (self.slot not in ("blue", "green") or self.build <= 0):
            raise ValueError("Invalid deployment slot or build")


def load_config() -> Config:
    env = os.environ
    web_dir = env.get("STEMAPP_WEB")
    return Config(
        data_dir=Path(env.get("STEMAPP_DATA", "data")),
        address=env.get("STEMAPP_ADDRESS", "http://localhost:8420").rstrip("/"),
        proxy=env.get("STEMAPP_PROXY", ""),
        host=env.get("STEMAPP_HOST", "127.0.0.1"),
        port=int(env.get("STEMAPP_PORT", "8420")),
        app_port=int(env.get("STEMAPP_APP_PORT", "8422")),
        web_dir=Path(web_dir) if web_dir else None,
        slot=env.get("SLOT", ""),
        build=int(env["BUILD"]) if env.get("SLOT") else 0,
        # Anything but this one word keeps the app locked.
        sign_in=env.get("STEMAPP_SIGN_IN", "").strip().lower() != "off",
        control=Path(env.get("STEMAPP_CONTROL", "/control")),
    )
