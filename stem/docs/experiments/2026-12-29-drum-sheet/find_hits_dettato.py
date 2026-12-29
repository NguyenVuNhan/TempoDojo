"""Experiment script: Dettato (drum kit output only, Apache 2.0) finder variant.

Never loads Dettato's orchestral output; reads kit.onnx produced by stripping the orchestral branch.
Kept beside rules.md as the experimental alternative compared against ADTOF in step 1.
"""

from __future__ import annotations

import json
import sys
import time
from collections import defaultdict
from pathlib import Path
from typing import Any

import numpy as np
from scipy.signal import find_peaks, resample_poly

from stemapp.worker.find_hits import (
    MAX_HITS,
    OUT_OF_MEMORY,
    RATE,
    START,
    detect_doubt,
    measure_loudness,
    peak_rss_mib,
    read_audio,
)

DET_MAP: dict[int, tuple[str, str]] = {
    35: ("kick", "kick"),
    36: ("kick", "kick"),
    37: ("snare", "snare"),
    38: ("snare", "snare"),
    39: ("snare", "snare"),
    40: ("snare", "snare"),
    41: ("tom", "tom.low"),
    43: ("tom", "tom.low"),
    45: ("tom", "tom.mid"),
    47: ("tom", "tom.mid"),
    48: ("tom", "tom.high"),
    50: ("tom", "tom.high"),
    42: ("hihat", "hihat.closed"),
    44: ("hihat", "hihat.pedal"),
    46: ("hihat", "hihat.open"),
    49: ("cymbal", "cymbal.crash"),
    52: ("cymbal", "cymbal.crash"),
    55: ("cymbal", "cymbal.crash"),
    57: ("cymbal", "cymbal.crash"),
    51: ("cymbal", "cymbal.ride"),
    53: ("cymbal", "cymbal.ride"),
    59: ("cymbal", "cymbal.ride"),
}

# Groove-tuned per-family thresholds (never tuned on evaluation songs).
THRESHOLDS: dict[str, float] = {
    "kick": 0.45,
    "snare": 0.45,
    "tom": 0.30,
    "hihat": 0.40,
    "cymbal": 0.35,
}
DETAIL_MIN_CONF = 0.70


def load_kit_session(models_dir: Path) -> Any:
    import onnxruntime as ort

    opts = ort.SessionOptions()
    opts.intra_op_num_threads = 2
    opts.inter_op_num_threads = 1
    return ort.InferenceSession(str(models_dir / "kit.onnx"), opts, providers=["CPUExecutionProvider"])


def detect_kit(wave: np.ndarray, session: Any, thresholds: dict[str, float] = THRESHOLDS) -> list[tuple[float, str, str, float]]:
    by_fam: dict[str, list[tuple[float, str, float]]] = defaultdict(list)
    step = RATE * 30
    for i in range(0, len(wave), step):
        left = max(0, i - RATE)
        y = wave[left : i + 31 * RATE]
        if len(y) == 0:
            continue
        z = resample_poly(y, 160, 441).astype(np.float32)
        frames = np.array(min(len(z) // 160, (len(y) - 1) // 441 + 1), dtype="int64")
        act = session.run(["kit"], {"audio44": y[None], "audio16": z[None], "frames": frames})[0][0]
        for pitch, (fam, detail) in DET_MAP.items():
            col = act[:, pitch - 27]
            th = thresholds[fam]
            for j in find_peaks(col, height=th, distance=3)[0]:
                sample = left + int(j) * 882
                if i <= sample < min(len(wave), i + step):
                    by_fam[fam].append((left / RATE + int(j) / 50.0, detail, float(col[int(j)])))
    out: list[tuple[float, str, str, float]] = []
    for fam, items in by_fam.items():
        items.sort()
        kept: list[tuple[float, str, float]] = []
        for t, detail, v in items:
            if kept and t - kept[-1][0] < 0.035:
                if v > kept[-1][2]:
                    kept[-1] = (t, detail, v)
            else:
                kept.append((t, detail, v))
        for t, detail, v in kept:
            shown = detail if v >= DETAIL_MIN_CONF else fam
            out.append((t, fam, shown, v))
    out.sort(key=lambda x: x[0])
    return out


def main() -> int:
    parts, out, models_dir = (Path(a) for a in sys.argv[1:4])
    drums_wave, mix_wave = read_audio(parts)
    beats_path = parts / "beats.json"
    beats = json.loads(beats_path.read_text(encoding="utf-8")) if beats_path.is_file() else []
    try:
        net = load_kit_session(models_dir)
        d_hits = detect_kit(drums_wave, net)
        m_hits = detect_kit(mix_wave, net) if mix_wave is not None else []
    except MemoryError:
        return OUT_OF_MEMORY
    # Combine drums + mix hi-hats (same rule)
    combined = [{"t": t, "kind": fam, "shown": shown, "raw": v} for t, fam, shown, v in d_hits]
    d_hh = [t for t, fam, _, _ in d_hits if fam == "hihat"]
    for t, fam, shown, v in m_hits:
        if fam == "hihat" and not any(abs(t - dt) <= 0.050 for dt in d_hh):
            combined.append({"t": t, "kind": fam, "shown": shown, "raw": v})
    combined.sort(key=lambda x: x["t"])
    if len(combined) > MAX_HITS:
        combined = combined[:MAX_HITS]
    loud = measure_loudness(drums_wave, combined)
    doubt = detect_doubt(combined, loud, beats)
    raw = {
        "format": 1,
        "hits": [[round(h["t"], 3), h["shown"], round(min(1.0, h["raw"]), 2), round(min(1.0, h["raw"]), 2)] for h in combined],
        "doubt": doubt,
        "heard": {"loudnessDb": loud},
    }
    res = {"raw": raw, "seconds": round(time.perf_counter() - START, 2), "peakMiB": peak_rss_mib()}
    out.write_text(json.dumps(res, separators=(",", ":")), encoding="utf-8")
    return 0


if __name__ == "__main__":
    sys.exit(main())
