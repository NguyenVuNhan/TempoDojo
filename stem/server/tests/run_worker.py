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
from stemapp.worker import loop
from stemapp.worker.process import Failed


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
    loop.ASK_EVERY = 0.5
    loop.Worker(sys.argv[1], sys.argv[3], Path(sys.argv[2]), split, beats, fetch).run()
