"""Recognises a recording by its sound, whatever file it comes in.

A print is how loud each range of pitches is, 32 times a second. Another format, volume or a longer silence at the
start leaves nearly all of it as it was. A missing instrument or another performance does not, and it has to stay
that way: a version without drums is a different song to someone who plays drums.
"""

import base64
from pathlib import Path

import numpy as np
import soundfile as sf

from stemapp.shared import SAMPLE_RATE

WINDOW = 16384
HOP = 1378
BANDS = 24
_EDGES = np.round(np.geomspace(60, 10_000, BANDS + 1) * WINDOW / SAMPLE_RATE).astype(int)
# How much later or earlier the same recording may start in the other file (20 seconds).
MOST_SHIFT = 20 * 32
# Only what can be heard counts: this far below the loudest moment, in dB.
HEARD = 40
# A spot differs if it is this many dB off, once the volume is evened out.
OFF_BY = 3
# The share of spots that may differ. Measured on real songs: copies in other formats up to 0.008 (0.021 as 22 kHz mono),
# a version without drums 0.3, one without an instrument that hardly plays 0.026. When in doubt, a song is split again.
SAME_BELOW = 0.02


def fingerprint(wav: Path) -> str:
    shape = np.hanning(WINDOW).astype(np.float32)
    rows = []
    with sf.SoundFile(wav) as file:
        for block in file.blocks(HOP * 255 + WINDOW, overlap=WINDOW - HOP, dtype="float32", always_2d=True):
            mono = block.mean(axis=1)
            if len(mono) < WINDOW:
                break
            frames = np.lib.stride_tricks.sliding_window_view(mono, WINDOW)[::HOP]
            power = np.abs(np.fft.rfft(frames * shape, axis=1)) ** 2
            rows.append(10 * np.log10(np.add.reduceat(power, _EDGES, axis=1)[:, :BANDS] + 1e-9))
    if not rows:
        return ""
    loud = np.concatenate(rows)
    # Half a dB a step, with the loudest moment at 255.
    steps = np.clip(np.round(255 + 2 * (loud - loud.max())), 0, 255).astype(np.uint8)
    return base64.b64encode(steps.tobytes()).decode()


def _read(text: str) -> np.ndarray:
    return np.frombuffer(base64.b64decode(text), dtype=np.uint8).reshape(-1, BANDS).astype(np.float32) / 2


def _lined_up(a: np.ndarray, b: np.ndarray, shift: int) -> tuple[np.ndarray, np.ndarray] | None:
    x, y = a[max(0, shift) :], b[max(0, -shift) :]
    length = min(len(x), len(y))
    # Nearly all of both must overlap, or a short stretch could match by chance.
    return (x[:length], y[:length]) if length > 1 and length >= 0.8 * max(len(a), len(b)) else None


def _between(rows: np.ndarray, part: np.float32) -> np.ndarray:
    """About what the print would have been a part of a moment later."""
    return rows[:-1] * (1 - part) + rows[1:] * part


def _off(gap: np.ndarray) -> float:
    return float(np.abs(gap - gap.mean()).mean())


def _compare(one: str, other: str) -> tuple[float, float]:
    """`difference` and `shift`."""
    a, b = _read(one), _read(other)

    def rough(shift: int) -> float:
        pair = _lined_up(a, b, shift)
        return np.inf if pair is None else _off(pair[0][::4] - pair[1][::4])

    whole = min(range(-MOST_SHIFT, MOST_SHIFT + 1), key=rough)
    pair = _lined_up(a, b, whole)
    if pair is None:
        return 1.0, 0.0
    # The best place is usually between two moments.
    x, y = pair
    tries = [(x[:-1], y[:-1], 0.0)]
    for part in np.arange(0.125, 0.75, 0.125, dtype=np.float32):
        tries += [(_between(x, part), y[:-1], part), (x[:-1], _between(y, part), -part)]
    x, y, rest = min(tries, key=lambda pair: _off(pair[0] - pair[1]))
    heard = np.maximum(x - a.max(), y - b.max()) > -HEARD
    gap = x - y
    gap = gap - np.median(gap, axis=0)
    differs = float((np.abs(gap[heard]) > OFF_BY).mean()) if heard.any() else 1.0
    return differs, float(whole + rest) * HOP / SAMPLE_RATE


def difference(one: str, other: str) -> float:
    """The share of audible spots that differ, from 0 to 1, with the two lined up as well as possible."""
    return _compare(one, other)[0]


def shift(one: str, other: str) -> float:
    """Seconds to add to a time in `other` to get the same moment in `one`. Only means something if they are the same."""
    return _compare(one, other)[1]


def same(one: str, other: str) -> bool:
    return difference(one, other) < SAME_BELOW
