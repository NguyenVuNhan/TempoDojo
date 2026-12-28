"""Finds drum pattern changes and possible fills in one song.

Usage: python -m stemapp.worker.find_drums <parts folder> <out.json> <models folder> <cuda|cpu> <limit in MiB>

Reads drums/*.flac and beats.json from the parts folder. Exit code 0 is done, 3 is out of memory,
anything else is broken. out.json is {"raw": {"changes": [t], "fills": [[from, to]]}, "seconds", "peakMiB"}.
cuda or cpu makes no difference.
"""

from __future__ import annotations

import json
import sys
import time
from pathlib import Path

import numpy as np
import soundfile as sf
from scipy import fft, ndimage, signal

from stemapp.beat_repair import repair_beats

START = time.perf_counter()
RATE = 44100
MIN_BEATS = 8
MIN_WHOLE_BARS = 9
OUT_OF_MEMORY = 3


def log(*items: object) -> None:
    print(f"{time.perf_counter() - START:7.1f}s", *items, file=sys.stderr, flush=True)


def _windows_peak_rss_mib() -> int:
    if sys.platform != "win32":
        return 0
    import ctypes
    from ctypes import wintypes

    class MemoryCounters(ctypes.Structure):
        _fields_ = [
            ("cb", wintypes.DWORD),
            ("PageFaultCount", wintypes.DWORD),
            ("PeakWorkingSetSize", ctypes.c_size_t),
            ("WorkingSetSize", ctypes.c_size_t),
            ("QuotaPeakPagedPoolUsage", ctypes.c_size_t),
            ("QuotaPagedPoolUsage", ctypes.c_size_t),
            ("QuotaPeakNonPagedPoolUsage", ctypes.c_size_t),
            ("QuotaNonPagedPoolUsage", ctypes.c_size_t),
            ("PagefileUsage", ctypes.c_size_t),
            ("PeakPagefileUsage", ctypes.c_size_t),
        ]

    kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
    kernel32.GetCurrentProcess.restype = wintypes.HANDLE
    kernel32.K32GetProcessMemoryInfo.argtypes = [
        wintypes.HANDLE,
        ctypes.POINTER(MemoryCounters),
        wintypes.DWORD,
    ]
    kernel32.K32GetProcessMemoryInfo.restype = wintypes.BOOL
    counters = MemoryCounters()
    counters.cb = ctypes.sizeof(counters)
    if not kernel32.K32GetProcessMemoryInfo(kernel32.GetCurrentProcess(), ctypes.byref(counters), counters.cb):
        return 0
    return round(counters.PeakWorkingSetSize / 2**20)


def peak_rss_mib() -> int:
    try:
        import resource
    except ImportError:
        return _windows_peak_rss_mib()
    rss = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss
    divisor = 2**20 if sys.platform == "darwin" else 1024
    return round(rss / divisor)


def read_part(folder: Path) -> np.ndarray:
    chunks = []
    for i, path in enumerate(sorted(folder.glob("*.flac"))):
        if int(path.stem) != i:
            raise ValueError(f"piece {path.name} is out of order")
        audio, rate = sf.read(path, dtype="float32", always_2d=True)
        if rate != RATE:
            raise ValueError(f"expected {RATE} Hz, got {rate}")
        chunks.append(audio.mean(axis=1))
    if not chunks:
        raise FileNotFoundError(f"no pieces in {folder}")
    return np.concatenate(chunks)


def drums(wave: np.ndarray, beats: list[float], down: list[int]) -> dict[str, list]:
    """Positive spectral changes in three bands, assigned to nearest sixteenth."""
    if len(beats) < MIN_BEATS or len(down) - 1 < MIN_WHOLE_BARS:
        return {"changes": [], "fills": []}
    if len(wave) < 2048 + 220:
        return {"changes": [], "fills": []}

    freq = fft.rfftfreq(2048, 1 / RATE)
    bands = np.searchsorted(freq, [30, 150, 3000, 16000])
    frames = np.lib.stride_tricks.sliding_window_view(wave, 2048)[::220]
    flux = []
    for k in range(0, len(frames), 1500):
        block = frames[max(0, k - 1) : k + 1500] * np.hanning(2048)
        delta = np.maximum(0, np.diff(abs(fft.rfft(block)), axis=0))
        flux.append([delta[:, a:b].sum(1) for a, b in zip(bands, bands[1:])])
    strength = np.hstack(flux).T
    strength /= np.percentile(strength, 99.8, axis=0) + 1e-8
    peaks = np.zeros_like(strength)
    for j, values in enumerate(strength.T):
        idx = signal.find_peaks(values, distance=10, prominence=0.12, height=0.18)[0]
        peaks[idx, j] = values[idx]
    sec = (np.arange(len(peaks)) * 220 + 1134) / RATE
    ticks = np.rint(np.interp(sec, beats, np.arange(len(beats)), left=-1, right=len(beats)) * 4).astype(int)
    grid = np.zeros((4 * len(beats) + 1, 3))
    valid = (ticks >= 0) & (ticks < 4 * (len(beats) - 1))
    np.maximum.at(grid, ticks[valid], peaks[valid])
    bars = [grid[a * 4 : b * 4] for a, b in zip(down, down[1:])]
    # Compare complete bars only. Resample unequal counts to a common phase.
    patterns = []
    for bar in bars:
        v = np.zeros((16, 3))
        np.maximum.at(v, np.arange(len(bar)) * 16 // len(bar), bar)
        patterns.append(ndimage.gaussian_filter1d(np.minimum(v, 1.5), 0.55, axis=0).ravel())
    x = np.array(patterns)

    def distance(a: np.ndarray, b: np.ndarray) -> float:
        return float(np.linalg.norm(a - b) / max(1.0, float(np.linalg.norm(a)), float(np.linalg.norm(b))))

    scores = np.zeros(len(x))
    for i in range(4, len(x) - 3):
        left, right = x[i - 4 : i], x[i : i + 4]
        a, b = left.mean(0), right.mean(0)
        if all(distance(v, b) < distance(v, a) for v in right):
            scores[i] = distance(a, b)
    changes = signal.find_peaks(scores, distance=4, height=0.45)[0]
    candidates = []
    for i in range(3, len(x) - 1):
        base = np.median(x[i - 3 : i], axis=0)
        if np.linalg.norm(base) < 0.35:
            continue
        for n in [1, 2]:
            if i + n >= len(x):
                continue
            returns = distance(base, x[i + n]) < 0.48
            before_change = (i + n) in changes
            diffs = [distance(base, v) for v in x[i : i + n]]
            if (
                (returns or before_change)
                and min(diffs) > 0.56
                and all(np.linalg.norm(v) > 0.7 * np.linalg.norm(base) for v in x[i : i + n])
            ):
                candidates.append((i, n))
    fills = []
    for i, n in sorted(candidates, key=lambda c: (c[0], -c[1])):
        if not fills or i > sum(fills[-1]):
            fills.append((i, n))

    bar_starts = [float(beats[i]) for i in down]
    return {
        "changes": [bar_starts[int(i)] for i in changes],
        "fills": [[bar_starts[i], bar_starts[i + n]] for i, n in fills],
    }


def find(parts: Path) -> dict[str, list]:
    original = json.loads((parts / "beats.json").read_text(encoding="utf-8"))
    repaired = repair_beats(original)
    beats = [float(beat["t"]) for beat in repaired]
    down = [i for i, beat in enumerate(repaired) if beat["down"]]
    if len(beats) < MIN_BEATS or len(down) - 1 < MIN_WHOLE_BARS:
        return {"changes": [], "fills": []}
    wave = read_part(parts / "drums")
    return drums(wave, beats, down)


def main() -> int:
    parts, out = (Path(arg) for arg in sys.argv[1:3])
    device = sys.argv[4]
    int(sys.argv[5])
    if device not in ("cuda", "cpu"):
        raise SystemExit(f"unknown device {device}")
    try:
        raw = find(parts)
    except MemoryError as error:
        log("peak normal memory MiB", peak_rss_mib())
        log("out of memory:", error)
        return OUT_OF_MEMORY
    peak = peak_rss_mib()
    result = {"raw": raw, "seconds": round(time.perf_counter() - START, 2), "peakMiB": peak}
    temporary = out.with_name(out.name + ".part")
    temporary.write_text(json.dumps(result, allow_nan=False), "utf8")
    temporary.replace(out)
    log("done,", len(raw["changes"]), "changes,", len(raw["fills"]), "fills")
    return 0


if __name__ == "__main__":
    sys.exit(main())
