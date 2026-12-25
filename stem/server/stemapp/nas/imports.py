"""Takes in songs from the old library that the owner copied into the `import` folder."""

import hashlib
import json
import logging
import os
from pathlib import Path

from stemapp.nas.library import Library
from stemapp.nas.people import People
from stemapp.nas.settings import Settings, default_state
from stemapp.shared import expected_files

logger = logging.getLogger(__name__)

LIST = "checksums.json"


class Importer:
    def __init__(self, folder: Path, library: Library, people: People, settings: Settings) -> None:
        self._folder = folder
        self._library = library
        self._people = people
        self._settings = settings
        self._told: set[str] = set()

    def run(self) -> list[str]:
        """Safe to repeat at any time, including while files are still being copied in."""
        owner = next((person for person in self._people.everyone() if person["owner"]), None)
        if owner is None or not self._folder.is_dir():
            return []
        done = []
        for source in sorted(self._folder.iterdir()):
            if (source / LIST).is_file() and source.name not in self._told:
                try:
                    if self._take(source, owner["id"]):
                        done.append(source.name)
                except Exception as error:
                    self._told.add(source.name)
                    logger.warning("Can't take in %s: %s", source, error)
        return done

    def _take(self, source: Path, owner_id: int) -> bool:
        target = self._library.folder(source.name)
        if target.exists():
            raise ValueError("this song is already in the library")
        files: dict[str, dict] = json.loads((source / LIST).read_text(encoding="utf-8"))
        for name, wanted in files.items():
            path = source / name
            if not path.is_file() or path.stat().st_size != wanted["size"]:
                return False  # still being copied
        for name, wanted in files.items():
            with (source / name).open("rb") as file:
                if hashlib.file_digest(file, "sha256").hexdigest() != wanted["sha256"]:
                    raise ValueError(f"{name} was damaged while copying; copy the folder again and restart")
        song = json.loads((source / "song.json").read_text(encoding="utf-8"))
        if song["id"] != source.name or song["status"] != "ready" or not expected_files(song["frames"]) <= set(files):
            raise ValueError("it isn't a complete song")
        settings_file = source / "settings.json"
        if settings_file.is_file():
            saved = json.loads(settings_file.read_text(encoding="utf-8"))
            self._settings.change(owner_id, song["id"], {k: v for k, v in saved.items() if k in default_state()})
        for name in ("settings.json", LIST):
            (source / name).unlink(missing_ok=True)
        os.replace(source, target)
        logger.info("Took in %r", song["title"])
        return True
