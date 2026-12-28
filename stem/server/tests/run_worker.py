"""The real PC worker with a stand-in for the AI. Usage: run_worker.py <nas_address> <work_dir> <worker_key>"""

import json
import shutil
import sys
import time
from pathlib import Path

import numpy as np
import soundfile as sf

from make_video import make_video
from stemapp.shared import PARTS
from stemapp.worker import loop, sections
from stemapp.worker.process import Failed


def _standin_find(model: str, parts: Path, out: Path) -> None:
    """Fast stand-in section finder for tests and local trials without AI models."""
    duration = sum(sf.info(p).duration for p in sorted((parts / "drums").glob("*.flac")))
    if model == "drums":
        raw: dict = {
            "changes": [round(duration * 0.5, 2)] if duration >= 2.0 else [],
            "fills": [[round(duration * 0.4, 2), round(duration * 0.5, 2)]] if duration >= 4.0 else [],
        }
    elif duration < 2.0:
        raw = {"segments": [{"start": 0.0, "end": round(max(duration, 0.5), 2), "label": "verse"}]}
    else:
        marks = [0.0, round(duration * 0.25, 2), round(duration * 0.5, 2), round(duration * 0.75, 2), round(duration, 2)]
        labels = ("intro", "verse", "chorus", "outro")
        raw = {"segments": [{"start": a, "end": b, "label": label} for a, b, label in zip(marks, marks[1:], labels)]}
    temp = out.with_name(out.name + ".part")
    temp.write_text(json.dumps({"raw": raw, "seconds": 0.1, "peakMiB": 0}), encoding="utf-8")
    temp.replace(out)


def split(wav, out_dir, on_progress, _stop):
    for done, part in enumerate(PARTS, 1):
        shutil.copy2(wav, out_dir / f"{part}.wav")
        on_progress(done * 16)


def beats(wav, out_json, _stop):
    count = int(sf.info(wav).duration * 2)
    out_json.write_text(json.dumps([{"t": i * 0.5, "down": i % 4 == 0} for i in range(count)]))


def fetch(video, folder, on_progress, _stop, _picture=True):
    """Eight seconds of a tone with a plain picture, as if from YouTube."""
    if video == "private0000":
        raise Failed("yt_private")
    on_progress(40)
    time.sleep(4)  # the page looks every 2 seconds
    tone = (3000 * np.sin(np.arange(8 * 44100) / 20)).astype(np.int16)
    sf.write(folder / "tone.wav", np.column_stack((tone, tone)), 44100)
    make_video(folder / "source.mp4", seconds=8, sound=folder / "tone.wav")
    title = "The Band - The Song (Official Video)"
    return folder / "source.mp4", {"title": title, "channel": "x", "track": "", "artist": ""}


if __name__ == "__main__":
    if len(sys.argv) >= 5 and sys.argv[1] == "--find":
        _standin_find(sys.argv[2], Path(sys.argv[3]), Path(sys.argv[4]))
        raise SystemExit(0)
    loop.ASK_EVERY = 0.5
    sections.ROOM_LOOK_GAP = 0.0
    sections.ALIVE_EVERY = 0.5
    work_dir = Path(sys.argv[2])
    script = str(Path(__file__).resolve())
    sec_work = sections.SectionWork(
        sys.argv[1],
        sys.argv[3],
        work_dir.parent / "sections",
        ready=lambda _home: {"songformer": "standin-1", "allinone": "standin-1"},
        command=lambda _home, model: [sys.executable, script, "--find", model],
        install=lambda _home, _stop: None,
        check_room=lambda: True,
    )
    loop.Worker(sys.argv[1], sys.argv[3], work_dir, split, beats, fetch, sections=sec_work).run()
