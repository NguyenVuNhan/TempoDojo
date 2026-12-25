"""Finds the beats in one WAV. Usage: python -m stemapp.worker.beats_cli <wav> <out_json> <models_dir>"""

import json
import os
import sys
from collections.abc import Sequence
from pathlib import Path

from stemapp.beat_repair import fill_holes, find_holes

MODEL = "final0"
DOWNBEAT_TOLERANCE = 0.03
# The model reads 30 s at a time, dropping a few frames at each edge.
WINDOW = 1500
BORDER = 6


def to_beats(beats: Sequence[float], downs: Sequence[float]) -> list[dict]:
    return [
        {"t": round(float(t), 3), "down": any(abs(t - d) <= DOWNBEAT_TOLERANCE for d in downs)}
        for t in beats
    ]


def load_tracker(models_dir: Path):
    os.environ["TORCH_HOME"] = str(models_dir / "torch")
    import torch
    from beat_this.inference import Audio2Beats

    device = "cuda" if torch.cuda.is_available() else "cpu"
    return Audio2Beats(checkpoint_path=MODEL, device=device, dbn=False)


def detect(tracker, audio, sample_rate: int) -> list[dict]:
    """
    The model can miss beats near the edge of a window, where it hears too little of what
    comes before or after. If beats are missing, read again with the windows moved and fill
    in only those places: elsewhere the readings may count at half or double the speed.
    """
    spect = tracker.signal2spect(audio, sample_rate)
    first = _read(tracker, spect, 0)
    beats = to_beats(*tracker.frames2beats(first[0], first[1]))
    if not find_holes(beats):
        return beats
    readings = [first, *(_read(tracker, spect, WINDOW * k // 3) for k in (1, 2))]
    return fill_holes(beats, to_beats(*tracker.frames2beats(*_most_central(readings))))


def _read(tracker, spect, moved: int):
    """Beat and bar start scores per frame, and how far each frame was from its window's edge."""
    import torch
    from beat_this.inference import split_piece

    padded = torch.nn.functional.pad(spect, (0, 0, moved, 0))
    beat, down = (scores.cpu()[moved:] for scores in tracker.spect2frames(padded))
    _, starts = split_piece(padded, WINDOW, BORDER)
    at = torch.arange(len(padded))
    depth = torch.zeros(len(padded), dtype=torch.long)
    # Where windows overlap, the model keeps the earlier one.
    for start in reversed([int(start) for start in starts]):
        used = (at >= start + BORDER) & (at < start + WINDOW - BORDER)
        depth[used] = torch.minimum(at - start, start + WINDOW - at)[used]
    return beat, down, depth[moved:]


def _most_central(readings):
    import torch

    beat, down, depth = (torch.stack(kind) for kind in zip(*readings))
    best = depth.argmax(0, keepdim=True)
    return beat.gather(0, best)[0], down.gather(0, best)[0]


def main() -> None:
    import soundfile as sf

    wav, out_json, models_dir = (Path(arg) for arg in sys.argv[1:4])
    audio, sample_rate = sf.read(wav, dtype="float32", always_2d=True)
    beats = detect(load_tracker(models_dir), audio, sample_rate)
    out_json.write_text(json.dumps(beats), encoding="utf-8")


if __name__ == "__main__":
    main()
