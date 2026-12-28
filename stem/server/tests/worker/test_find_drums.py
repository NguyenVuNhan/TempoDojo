import json
import sys
from pathlib import Path

import numpy as np
import pytest
import soundfile as sf

pytest.importorskip("scipy")

from stemapp.worker import find_drums
from stemapp.worker.find_drums import OUT_OF_MEMORY, RATE, find, main, peak_rss_mib


def _hit(kind: str, rng: np.random.Generator) -> np.ndarray:
    if kind == "kick":
        t = np.arange(int(0.10 * RATE)) / RATE
        return (0.9 * np.sin(2.0 * np.pi * 70.0 * t) * np.exp(-35.0 * t)).astype(np.float32)
    if kind == "snare":
        t = np.arange(int(0.08 * RATE)) / RATE
        tone = 0.5 * np.sin(2.0 * np.pi * 400.0 * t) + 0.5 * np.sin(2.0 * np.pi * 1200.0 * t)
        return (0.8 * tone * np.exp(-45.0 * t)).astype(np.float32)
    if kind == "hat":
        t = np.arange(int(0.04 * RATE)) / RATE
        noise = rng.standard_normal(len(t) + 2)
        high = np.diff(noise, n=2)
        high /= np.max(np.abs(high)) + 1e-8
        return (0.7 * high * np.exp(-70.0 * t)).astype(np.float32)
    raise ValueError(f"unknown hit {kind}")


def _render_bars(
    bar_patterns: list[list[tuple[int, str]]],
    beats_per_bar: int = 4,
    beat_seconds: float = 0.5,
) -> tuple[np.ndarray, list[dict]]:
    rng = np.random.default_rng(12345)
    hits = {name: _hit(name, rng) for name in ("kick", "snare", "hat")}
    sixteenth = beat_seconds / 4.0
    total_beats = len(bar_patterns) * beats_per_bar + 1
    beats = [
        {"t": round(i * beat_seconds, 3), "down": i % beats_per_bar == 0}
        for i in range(total_beats)
    ]
    length = int((total_beats * beat_seconds + 0.5) * RATE)
    wave = np.zeros(length, dtype=np.float32)
    for bar_index, events in enumerate(bar_patterns):
        bar_start = bar_index * beats_per_bar * beat_seconds
        for step, kind in events:
            sample = hits[kind]
            pos = int(round((bar_start + step * sixteenth) * RATE))
            end = min(pos + len(sample), length)
            wave[pos:end] += sample[: end - pos]
    return wave, beats


def _write_song(folder: Path, wave: np.ndarray, beats: list[dict], chunk_seconds: float = 12.0) -> Path:
    drums_dir = folder / "drums"
    drums_dir.mkdir(parents=True)
    step = int(chunk_seconds * RATE)
    for idx, start in enumerate(range(0, len(wave), step)):
        chunk = wave[start : start + step]
        stereo = np.column_stack((chunk, chunk))
        sf.write(drums_dir / f"{idx:04d}.flac", stereo, RATE, subtype="PCM_16")
    (folder / "beats.json").write_text(json.dumps(beats), encoding="utf-8")
    return folder


GROOVE_A = [(0, "kick"), (4, "snare"), (8, "kick"), (12, "snare")]
GROOVE_B = [
    (0, "hat"),
    (2, "kick"),
    (2, "hat"),
    (4, "hat"),
    (6, "kick"),
    (6, "hat"),
    (8, "hat"),
    (10, "kick"),
    (10, "hat"),
    (12, "hat"),
    (14, "kick"),
    (14, "hat"),
]
FILL_BAR = [
    (2, "snare"),
    (3, "snare"),
    (6, "snare"),
    (10, "snare"),
    (11, "snare"),
    (14, "snare"),
]


def test_one_change_after_eight_bars(tmp_path: Path):
    patterns = [GROOVE_A] * 8 + [GROOVE_B] * 8
    wave, beats = _render_bars(patterns)
    song = _write_song(tmp_path, wave, beats)

    result = find(song)
    assert result["changes"] == [16.0]
    assert result["fills"] == []


def test_one_fill(tmp_path: Path):
    patterns = [GROOVE_A] * 8 + [FILL_BAR] + [GROOVE_A] * 7
    wave, beats = _render_bars(patterns)
    song = _write_song(tmp_path, wave, beats)

    result = find(song)
    assert result["changes"] == []
    assert result["fills"] == [[16.0, 18.0]]


def test_neither_change_nor_fill(tmp_path: Path):
    wave, beats = _render_bars([GROOVE_A] * 16)
    song = _write_song(tmp_path, wave, beats)

    assert find(song) == {"changes": [], "fills": []}


def test_silence(tmp_path: Path):
    patterns: list[list[tuple[int, str]]] = [[] for _ in range(16)]
    wave, beats = _render_bars(patterns)
    song = _write_song(tmp_path, wave, beats)

    assert find(song) == {"changes": [], "fills": []}


def test_three_four_time(tmp_path: Path):
    groove_a = [(0, "kick"), (4, "snare"), (8, "snare")]
    groove_b = [
        (0, "hat"),
        (2, "kick"),
        (2, "hat"),
        (4, "hat"),
        (6, "kick"),
        (6, "hat"),
        (8, "hat"),
        (10, "kick"),
        (10, "hat"),
    ]
    wave, beats = _render_bars([groove_a] * 8 + [groove_b] * 8, beats_per_bar=3, beat_seconds=0.5)
    song = _write_song(tmp_path, wave, beats)

    result = find(song)
    assert result["changes"] == [12.0]
    assert result["fills"] == []


def test_no_beats_and_too_few_bars(tmp_path: Path):
    wave, _ = _render_bars([GROOVE_A] * 2)
    empty = _write_song(tmp_path / "empty", wave, [])
    assert find(empty) == {"changes": [], "fills": []}

    seven_beats = [{"t": i * 0.5, "down": i % 4 == 0} for i in range(7)]
    short = _write_song(tmp_path / "short", wave, seven_beats)
    assert find(short) == {"changes": [], "fills": []}

    eight_bars = [{"t": i * 0.5, "down": i % 4 == 0} for i in range(33)]
    eight = _write_song(tmp_path / "eight", wave, eight_bars)
    assert find(eight) == {"changes": [], "fills": []}


def test_cli_writes_atomically_and_ignores_device(tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    wave, beats = _render_bars([GROOVE_A] * 8 + [GROOVE_B] * 8)
    song = _write_song(tmp_path / "parts", wave, beats)
    out_cpu = tmp_path / "cpu.json"
    out_cuda = tmp_path / "cuda.json"

    monkeypatch.setattr(sys, "argv", ["find_drums.py", str(song), str(out_cpu), str(tmp_path), "cpu", "5120"])
    assert main() == 0
    monkeypatch.setattr(sys, "argv", ["find_drums.py", str(song), str(out_cuda), str(tmp_path), "cuda", "5120"])
    assert main() == 0

    assert not out_cpu.with_name(out_cpu.name + ".part").exists()
    cpu_data = json.loads(out_cpu.read_text(encoding="utf-8"))
    cuda_data = json.loads(out_cuda.read_text(encoding="utf-8"))
    assert set(cpu_data) == {"raw", "seconds", "peakMiB"}
    assert cpu_data["raw"] == cuda_data["raw"] == {"changes": [16.0], "fills": []}
    assert isinstance(cpu_data["seconds"], (int, float))
    assert isinstance(cpu_data["peakMiB"], int) and cpu_data["peakMiB"] >= 0


def test_cli_returns_out_of_memory_exit_code(tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    def boom(_parts: Path) -> dict[str, list]:
        raise MemoryError("no room")

    monkeypatch.setattr(find_drums, "find", boom)
    monkeypatch.setattr(
        sys,
        "argv",
        ["find_drums.py", str(tmp_path), str(tmp_path / "out.json"), str(tmp_path), "cpu", "5120"],
    )
    assert main() == OUT_OF_MEMORY
    assert not (tmp_path / "out.json").exists()


def test_peak_rss_works_without_resource(monkeypatch: pytest.MonkeyPatch):
    monkeypatch.setitem(sys.modules, "resource", None)
    peak = peak_rss_mib()
    assert isinstance(peak, int) and peak >= 0
