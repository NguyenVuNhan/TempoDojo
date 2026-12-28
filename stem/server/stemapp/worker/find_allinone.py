"""Find sections with the eight Harmonix folds on the six stored parts, without separating again."""

from __future__ import annotations

import json
import os
import resource
import sys
import time
from collections.abc import Callable
from pathlib import Path

START = time.perf_counter()
os.environ.update(HF_HUB_OFFLINE="1", TORCH_FORCE_WEIGHTS_ONLY_LOAD="1")

import numpy as np  # noqa: E402
import soundfile as sf  # noqa: E402

RATE = 44100
HOP = 441
BLOCK = 3000
OUT_OF_MEMORY = 3


def log(*items: object) -> None:
    print(f"{time.perf_counter() - START:7.1f}s", *items, file=sys.stderr, flush=True)


def peak_rss_mib() -> int:
    return round(resource.getrusage(resource.RUSAGE_SELF).ru_maxrss / 1024)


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


def spectrum(parts: Path, name: str, processor: Callable[[np.ndarray], np.ndarray]) -> np.ndarray:
    from allin1_infer.spectrogram import Signal

    wave = read_part(parts / ("guitar" if name == "other" else name))
    if name == "other":
        wave += read_part(parts / "piano")
        wave += read_part(parts / "other")
    mono = np.clip(np.rint(wave * 32768), -32768, 32767).astype("int16")
    del wave

    # Include three extra hops on both sides for centered windows.
    blocks = []
    for i in range(0, len(mono), BLOCK * HOP):
        offset = min(i, 3 * HOP)
        block = mono[i - offset : i + (BLOCK + 3) * HOP]
        spec = processor(Signal(block, sample_rate=RATE))
        blocks.append(np.array(spec[offset // HOP : offset // HOP + BLOCK]))
        del spec
    return np.concatenate(blocks)


def find(parts: Path, models: Path, device_name: str, limit_mib: int) -> tuple[list[dict[str, float | str]], int]:
    import torch
    from allin1_infer.models import load_pretrained_model
    from allin1_infer.postprocessing.functional import postprocess_functional_structure
    from allin1_infer.spectrogram import STEM_NAMES, build_spec_processor

    device = torch.device("cuda:0" if device_name == "cuda" else "cpu")
    if device.type == "cuda":
        total = torch.cuda.get_device_properties(device).total_memory
        torch.cuda.set_per_process_memory_fraction(min(1.0, limit_mib * 2**20 / total), device)

    processor = build_spec_processor()
    specs = [spectrum(parts, name, processor) for name in STEM_NAMES]
    with torch.inference_mode():
        model = load_pretrained_model("harmonix-all", cache_dir=str(models / "hub"), device=device)
        logits = model(torch.from_numpy(np.stack(specs))[None].to(device))
        segments = postprocess_functional_structure(logits, model.cfg)
        raw = [dict(start=float(s.start), end=float(s.end), label=s.label) for s in segments]
    if device.type == "cuda":
        reserved = round(torch.cuda.max_memory_reserved(device) / 2**20)
        log("peak reserved MiB", reserved, "allocated MiB", round(torch.cuda.max_memory_allocated(device) / 2**20))
    else:
        reserved = peak_rss_mib()
    log("peak normal memory MiB", peak_rss_mib())
    return raw, reserved


def out_of_memory(error: BaseException) -> bool:
    import torch

    if isinstance(error, (MemoryError, torch.OutOfMemoryError)):
        return True
    return isinstance(error, RuntimeError) and (
        "out of memory" in str(error) or "can't allocate memory" in str(error))


def main() -> int:
    parts, out, models = (Path(arg) for arg in sys.argv[1:4])
    device, limit = sys.argv[4], int(sys.argv[5])
    if device not in ("cuda", "cpu"):
        raise SystemExit(f"unknown device {device}")
    try:
        raw, peak = find(parts, models.resolve(), device, limit)
    except BaseException as error:  # noqa: BLE001 - the exit code tells the worker what happened
        if out_of_memory(error):
            import torch

            if device == "cuda" and torch.cuda.is_initialized():
                log("peak reserved MiB", round(torch.cuda.max_memory_reserved() / 2**20))
            log("peak normal memory MiB", peak_rss_mib())
            log("out of memory:", error)
            return OUT_OF_MEMORY
        raise
    result = {"raw": {"segments": raw}, "seconds": round(time.perf_counter() - START, 2), "peakMiB": peak}
    temporary = out.with_name(out.name + ".part")
    temporary.write_text(json.dumps(result, allow_nan=False), "utf8")
    temporary.replace(out)
    log("done,", len(raw), "sections")
    return 0


if __name__ == "__main__":
    sys.exit(main())
