"""Packs the old single-PC library for the NAS: python -m stemapp.worker.export <library> <out>

Only reads the library. Copy the resulting folders into the NAS service's `import` folder.
"""

import hashlib
import json
import shutil
import sys
from pathlib import Path

from stemapp.shared import PARTS, expected_files
from stemapp.worker.small import write_small_pieces

LIST = "checksums.json"


def _digest(path: Path) -> str:
    with path.open("rb") as file:
        return hashlib.file_digest(file, "sha256").hexdigest()


def export_song(source: Path, target: Path) -> bool:
    """Returns False if the song isn't ready or was already packed."""
    song = json.loads((source / "song.json").read_text(encoding="utf-8"))
    if song["status"] != "ready" or (target / LIST).exists():
        return False
    shutil.rmtree(target, ignore_errors=True)
    target.mkdir(parents=True)
    for path in source.iterdir():
        if path.stem == "source" or path.name in ("song.json", "beats.json", "peaks.json"):
            shutil.copy2(path, target / path.name)
    if (source / "state.json").exists():
        shutil.copy2(source / "state.json", target / "settings.json")
    shutil.copytree(source / "parts", target / "parts")
    for part in PARTS:
        write_small_pieces(target / "parts" / part, target / "small" / part, song["frames"])
    missing = [path for path in expected_files(song["frames"]) if not (target / path).is_file()]
    if missing:
        raise RuntimeError(f"{song['title']} is incomplete in the library: {missing[:3]}")
    files = {
        path.relative_to(target).as_posix(): {"size": path.stat().st_size, "sha256": _digest(path)}
        for path in target.rglob("*")
        if path.is_file()
    }
    fresh = target / f"{LIST}.new"
    fresh.write_text(json.dumps(files), encoding="utf-8")
    fresh.replace(target / LIST)
    return True


def main() -> None:
    if len(sys.argv) != 3:
        raise SystemExit(__doc__)
    library, out = Path(sys.argv[1]), Path(sys.argv[2])
    for source in sorted((library / "songs").iterdir()):
        if (source / "song.json").is_file() and not source.name.startswith("."):
            title = json.loads((source / "song.json").read_text(encoding="utf-8"))["title"]
            print(f"{title}: {'packed' if export_song(source, out / source.name) else 'skipped'}", flush=True)


if __name__ == "__main__":
    main()
