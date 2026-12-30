"""Finds drum hits in one song using the ADTOF Frame_RNN ONNX model.

Before TempoDojo is sold, shows adverts or charges for codes, ADTOF (CC BY-NC-SA 4.0) must be
replaced and its drafts deleted.

Usage:
    python find_hits.py <parts folder> <out.json> <models folder> <cuda|cpu> <limit in MiB>

Reads drums/*.flac and, when present, the sum of all six stored parts plus beats.json.
Runs on CPU with two threads regardless of the device argument. Exit code 0 is done, 3 is
out of memory, anything else is broken.
out.json is {"raw": {"format": 1, "hits": [...], "doubt": ..., "heard": {...}}, "seconds", "peakMiB"}.
"""

from __future__ import annotations

import bisect
import json
import math
import sys
import time
from collections import defaultdict
from collections.abc import Callable, Sequence
from dataclasses import dataclass
from pathlib import Path
from statistics import median
from typing import Any

import numpy as np
import soundfile as sf

PARTS: tuple[str, ...] = ("vocals", "drums", "bass", "guitar", "piano", "other")

START = time.perf_counter()
RATE = 44100
WINDOW_SECONDS = 30
CONTEXT_SECONDS = 1
HOP = 441  # 100 fps
MODEL_FILE = "adtof.onnx"
OUT_OF_MEMORY = 3
MAX_HITS = 20_000
MAX_HEARD_BYTES = 600_000

KINDS: tuple[str, ...] = ("kick", "snare", "tom", "hihat", "cymbal")
# ADTOF maker's onset thresholds (peak minus causal local floor) for [kick, snare, tom, hihat, cymbal].
THRESHOLDS = np.array([0.22, 0.24, 0.32, 0.22, 0.30], dtype=np.float32)

MERGE_WINDOW = 0.050  # seconds for matching drums and full-mix hearings
LOUDNESS_WINDOW = 0.070  # seconds after each hit for median RMS loudness
SOFT_GAP_DB = 15.0
SOFT_SHARE = 0.5
TOM_SHARE = 0.25
MIN_ACTIVE_BARS = 8

# Sureness mapping verified in step 1 (rules.md):
# - Confirmed in both drums and mix ("both"): raw + 0.15 (white >= 0.70 at raw >= 0.55)
# - Hi-hat added from mix only ("mix"):       raw + 0.20 (white >= 0.70 at raw >= 0.50)
# - Drums-only without mix confirmation:      raw - 0.15 (white >= 0.70 at raw >= 0.85)
# Keeps zero copyrighted sheet counts in code while clearing >=90% white, <=60% grey, <=25% grey share
# on the real reference songs (90.5% / 51.3% / 17.2% vs GProTab; 90.2% / 46.3% / 17.2% vs BitMidi).
SURE_SHIFT_BOTH = 0.15
SURE_SHIFT_MIX = 0.20
SURE_SHIFT_DRUMS = -0.15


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


def _reflect_indices(indices: np.ndarray, length: int) -> np.ndarray:
    """Matches scipy.ndimage mode='reflect' (d c b a | a b c d | d c b a) for any positive length."""
    if length == 1:
        return np.zeros_like(indices)
    period = 2 * length
    mod = np.mod(indices, period)
    return np.where(mod < length, mod, period - 1 - mod)


def _max_filter1d_4(a: np.ndarray) -> np.ndarray:
    """Exact NumPy equivalent of scipy.ndimage.maximum_filter1d(a, 4, axis=0)."""
    n = len(a)
    if n == 0:
        return a.copy()
    p = a[_reflect_indices(np.arange(-2, n + 1), n)]
    return np.maximum.reduce([p[0:n], p[1 : n + 1], p[2 : n + 2], p[3 : n + 3]])


def _uniform_filter1d_12_orig4(a: np.ndarray) -> np.ndarray:
    """Exact NumPy equivalent of scipy.ndimage.uniform_filter1d(a, 12, axis=0, origin=4)."""
    n = len(a)
    if n == 0:
        return a.copy()
    p = a[_reflect_indices(np.arange(-10, n + 1), n)].astype(np.float64)
    cs = np.vstack([np.zeros((1, a.shape[1]), dtype=np.float64), np.cumsum(p, axis=0)])
    return ((cs[12:] - cs[:-12]) / 12.0).astype(a.dtype)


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


def read_audio(parts: Path) -> tuple[np.ndarray, np.ndarray | None]:
    """Reads the drums track, and the sum of all stored parts when other parts exist."""
    drums = read_part(parts / "drums")
    other_dirs = [parts / name for name in PARTS if name != "drums" and (parts / name).is_dir()]
    other_dirs = [d for d in other_dirs if any(d.glob("*.flac"))]
    if not other_dirs:
        return drums, None
    mix = drums.copy()
    for folder in other_dirs:
        part = read_part(folder)
        if len(part) > len(mix):
            grown = np.zeros(len(part), dtype=np.float32)
            grown[: len(mix)] = mix
            mix = grown
        mix[: len(part)] += part
    return drums, mix


def load_session(models_dir: Path) -> Any:
    import onnxruntime as ort

    model_path = models_dir / MODEL_FILE
    if not model_path.is_file():
        raise FileNotFoundError(f"model file not found: {model_path}")
    opts = ort.SessionOptions()
    opts.intra_op_num_threads = 2
    opts.inter_op_num_threads = 1
    return ort.InferenceSession(str(model_path), opts, providers=["CPUExecutionProvider"])


def detect_wave(wave: np.ndarray, session: Any) -> list[tuple[float, str, float]]:
    """Runs windowed ADTOF inference on a 44.1 kHz mono float32 waveform."""
    if len(wave) == 0:
        return []
    input_name = session.get_inputs()[0].name
    step = RATE * WINDOW_SECONDS
    context = RATE * CONTEXT_SECONDS
    hits: list[tuple[float, str, float]] = []
    for i in range(0, len(wave), step):
        left = max(0, i - context)
        right = min(len(wave), i + step + context)
        chunk = wave[left:right]
        if len(chunk) == 0:
            continue
        act = np.asarray(session.run(None, {input_name: chunk[None, :]})[0][0], dtype=np.float32)
        if act.ndim != 2 or act.shape[0] == 0 or act.shape[1] < len(KINDS):
            continue
        act = act[:, : len(KINDS)]
        peaks = _max_filter1d_4(act)
        floor = _uniform_filter1d_12_orig4(act)
        mask = (act == peaks) & ((act - floor) >= THRESHOLDS)
        for j, k in np.argwhere(mask):
            sample = left + int(j) * HOP
            if i <= sample < min(len(wave), i + step):
                t = left / RATE + int(j) / 100.0
                hits.append((t, KINDS[int(k)], float(act[int(j), int(k)])))
    hits.sort(key=lambda item: (item[0], KINDS.index(item[1])))
    return hits


def _has_match(t: float, kind: str, other_by_kind: dict[str, list[tuple[float, float]]]) -> float | None:
    items = other_by_kind.get(kind)
    if not items:
        return None
    idx = bisect.bisect_left(items, (t - MERGE_WINDOW, -1.0))
    best_score: float | None = None
    while idx < len(items) and items[idx][0] <= t + MERGE_WINDOW:
        score = items[idx][1]
        if best_score is None or score > best_score:
            best_score = score
        idx += 1
    return best_score


def combine_hearings(
    drums_hits: list[tuple[float, str, float]],
    mix_hits: list[tuple[float, str, float]] | None,
) -> list[dict[str, Any]]:
    """Keeps kick/snare/tom/cymbal from drums, adds mix hi-hats (deduped within 50 ms), records agreement."""
    mix_by_kind: dict[str, list[tuple[float, float]]] = defaultdict(list)
    if mix_hits:
        for t, kind, score in mix_hits:
            mix_by_kind[kind].append((t, score))
        for items in mix_by_kind.values():
            items.sort()

    drums_hh = sorted((t, score) for t, kind, score in drums_hits if kind == "hihat")
    combined: list[dict[str, Any]] = []
    for t, kind, score in drums_hits:
        matched = _has_match(t, kind, mix_by_kind) if mix_hits is not None else None
        in_both = matched is not None
        raw_score = max(score, matched) if (kind == "hihat" and matched is not None) else score
        src = "both" if in_both else "drums"
        combined.append({"t": t, "kind": kind, "raw": raw_score, "src": src})

    if mix_hits:
        drums_hh_map = {"hihat": drums_hh}
        for t, kind, score in mix_hits:
            if kind == "hihat" and _has_match(t, "hihat", drums_hh_map) is None:
                combined.append({"t": t, "kind": "hihat", "raw": score, "src": "mix"})

    combined.sort(key=lambda h: (h["t"], KINDS.index(h["kind"])))

    # Within-song strength rank per kind in (0, 1].
    by_kind: dict[str, list[tuple[float, int]]] = defaultdict(list)
    for idx, hit in enumerate(combined):
        by_kind[hit["kind"]].append((hit["raw"], idx))
    for items in by_kind.values():
        items.sort()
        n = len(items)
        for rank, (_, idx) in enumerate(items):
            combined[idx]["strength"] = (rank + 1) / n
    return combined


def lookup_sure(kind: str, raw_score: float, src: str) -> float:
    _ = kind
    if src == "both":
        shift = SURE_SHIFT_BOTH
    elif src == "mix":
        shift = SURE_SHIFT_MIX
    else:
        shift = SURE_SHIFT_DRUMS
    return min(0.99, max(0.0, raw_score + shift))


def measure_loudness(drums_wave: np.ndarray, hits: list[dict[str, Any]]) -> dict[str, float]:
    """Median 70 ms RMS loudness in dBFS per kind in the drums track."""
    win = max(1, int(round(LOUDNESS_WINDOW * RATE)))
    by_kind: dict[str, list[float]] = defaultdict(list)
    n_samples = len(drums_wave)
    for hit in hits:
        i0 = max(0, min(n_samples, int(round(hit["t"] * RATE))))
        seg = drums_wave[i0 : min(n_samples, i0 + win)]
        if len(seg) > 0:
            rms = float(np.sqrt(np.mean(seg * seg)))
            by_kind[hit["kind"]].append(rms)
    return {
        kind: round(20.0 * math.log10(max(median(values), 1e-9)), 1)
        for kind, values in by_kind.items()
        if values
    }


@dataclass(frozen=True)
class DoubtContext:
    hits: list[dict[str, Any]]
    counts: dict[str, int]
    loudness_db: dict[str, float]
    active_bars: int


DoubtRule = Callable[[DoubtContext], str | None]


def _doubt_no_snare_or_hihat(ctx: DoubtContext) -> str | None:
    if ctx.counts.get("snare", 0) == 0 and ctx.counts.get("hihat", 0) == 0:
        return "few"
    return None


def _doubt_too_few_bars(ctx: DoubtContext) -> str | None:
    if ctx.active_bars < MIN_ACTIVE_BARS:
        return "few"
    return None


def _doubt_too_soft(ctx: DoubtContext) -> str | None:
    if not ctx.loudness_db:
        return None
    loudest = max(ctx.loudness_db.values())
    soft_kinds = {kind for kind, db in ctx.loudness_db.items() if loudest - db >= SOFT_GAP_DB}
    soft_count = sum(ctx.counts.get(kind, 0) for kind in soft_kinds)
    if soft_count / len(ctx.hits) > SOFT_SHARE:
        return "soft"
    return None


def _doubt_more_toms_than_snares(ctx: DoubtContext) -> str | None:
    """Hand drums are heard as toms. A drum kit song had 12 % toms at most, a djembe song 29 %."""
    toms = ctx.counts.get("tom", 0)
    if toms > ctx.counts.get("snare", 0) and toms / len(ctx.hits) > TOM_SHARE:
        return "few"
    return None


# Checked in order; first non-None reason wins. Add new whole-song doubt checks here.
DOUBT_RULES: tuple[DoubtRule, ...] = (
    _doubt_no_snare_or_hihat,
    _doubt_too_few_bars,
    _doubt_too_soft,
    _doubt_more_toms_than_snares,
)


def detect_doubt(
    hits: list[dict[str, Any]],
    loudness_db: dict[str, float],
    beats: list[dict[str, Any]] | None,
    *,
    rules: Sequence[DoubtRule] = DOUBT_RULES,
) -> str | None:
    if not hits:
        return "few"
    counts: dict[str, int] = defaultdict(int)
    for hit in hits:
        counts[hit["kind"]] += 1
    down_times = sorted(float(b["t"]) for b in (beats or []) if b.get("down"))
    if len(down_times) >= 2:
        active_bars = len({bisect.bisect_right(down_times, hit["t"]) for hit in hits})
    else:
        active_bars = len({int(hit["t"] // 2.0) for hit in hits})
    ctx = DoubtContext(hits=hits, counts=dict(counts), loudness_db=loudness_db, active_bars=active_bars)
    for rule in rules:
        reason = rule(ctx)
        if reason is not None:
            return reason
    return None


def _pack_heard(
    drums_hits: list[tuple[float, str, float]],
    mix_hits: list[tuple[float, str, float]] | None,
    loudness_db: dict[str, float],
) -> dict[str, Any]:
    kind_to_id = {k: i for i, k in enumerate(KINDS)}
    heard: dict[str, Any] = {
        "drums": [[round(t, 3), kind_to_id[k], round(v, 3)] for t, k, v in drums_hits],
        "mix": [[round(t, 3), kind_to_id[k], round(v, 3)] for t, k, v in (mix_hits or [])],
        "loudnessDb": loudness_db,
    }
    if len(json.dumps(heard, separators=(",", ":")).encode("utf-8")) > MAX_HEARD_BYTES:
        heard = {"loudnessDb": loudness_db, "truncated": True}
    return heard


def find(parts: Path, models_dir: Path, *, session: Any | None = None) -> dict[str, Any]:
    drums_wave, mix_wave = read_audio(parts)
    beats_path = parts / "beats.json"
    beats = json.loads(beats_path.read_text(encoding="utf-8")) if beats_path.is_file() else []
    net = session if session is not None else load_session(models_dir)
    drums_hits = detect_wave(drums_wave, net)
    mix_hits = detect_wave(mix_wave, net) if mix_wave is not None else None
    combined = combine_hearings(drums_hits, mix_hits)
    if len(combined) > MAX_HITS:
        combined = combined[:MAX_HITS]
    loudness_db = measure_loudness(drums_wave, combined)
    doubt = detect_doubt(combined, loudness_db, beats)

    duration = len(drums_wave) / RATE
    out_hits: list[list[Any]] = []
    for hit in combined:
        t = min(max(0.0, round(hit["t"], 3)), round(duration, 3))
        strength = min(1.0, max(0.0, round(hit["strength"], 2)))
        sure = min(1.0, max(0.0, round(lookup_sure(hit["kind"], hit["raw"], hit["src"]), 2)))
        out_hits.append([t, hit["kind"], strength, sure])

    return {
        "format": 1,
        "hits": out_hits,
        "doubt": doubt,
        "heard": _pack_heard(drums_hits, mix_hits, loudness_db),
    }


def _is_out_of_memory(error: BaseException) -> bool:
    if isinstance(error, MemoryError):
        return True
    text = str(error).lower()
    return "out of memory" in text or "bad_alloc" in text or "failed to allocate" in text


def main(argv: list[str] | None = None) -> int:
    args = sys.argv[1:] if argv is None else argv
    if len(args) < 5:
        raise SystemExit("Usage: find_hits.py <parts folder> <out.json> <models folder> <cuda|cpu> <limit in MiB>")
    parts, out, models_dir = (Path(arg) for arg in args[:3])
    device = args[3]
    int(args[4])
    if device not in ("cuda", "cpu"):
        raise SystemExit(f"unknown device {device}")
    try:
        raw = find(parts, models_dir)
    except Exception as error:
        if _is_out_of_memory(error):
            log("peak normal memory MiB", peak_rss_mib())
            log("out of memory:", error)
            return OUT_OF_MEMORY
        raise
    peak = peak_rss_mib()
    result = {"raw": raw, "seconds": round(time.perf_counter() - START, 2), "peakMiB": peak}
    temporary = out.with_name(out.name + ".part")
    temporary.write_text(json.dumps(result, allow_nan=False, separators=(",", ":")), encoding="utf-8")
    temporary.replace(out)
    log("done,", len(raw["hits"]), "hits, doubt=", raw["doubt"])
    return 0


if __name__ == "__main__":
    sys.exit(main())
