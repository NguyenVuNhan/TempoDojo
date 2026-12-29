"""Unit tests for find_hits.py using made-up audio and a stand-in ONNX session."""

from __future__ import annotations

import json
import sys
from pathlib import Path
from types import SimpleNamespace

import numpy as np
import pytest
import soundfile as sf

from stemapp.worker import find_hits
from stemapp.worker.find_hits import (
    KINDS,
    OUT_OF_MEMORY,
    RATE,
    combine_hearings,
    detect_doubt,
    detect_wave,
    find,
    main,
    measure_loudness,
    peak_rss_mib,
)


class FakeSession:
    """Stand-in ONNX session that fires peaks at scheduled (seconds, kind_idx, score) events."""

    def __init__(self, events: list[tuple[float, int, float]] | None = None, *, by_call: list[list[tuple[float, int, float]]] | None = None):
        self.events = events or []
        self.by_call = by_call
        self.calls: list[int] = []
        self._chunk_start = 0

    def get_inputs(self):
        return [SimpleNamespace(name="audio")]

    def run(self, _outputs, feed):
        wave = feed["audio"][0]
        call_idx = len(self.calls)
        self.calls.append(len(wave))
        n_frames = max(1, len(wave) // 441 + 1)
        act = np.zeros((n_frames, len(KINDS)), dtype=np.float32)
        ev_list = self.by_call[call_idx] if self.by_call is not None else self.events
        for t_local, k, score in ev_list:
            j = int(round(t_local * 100))
            if 0 <= j < n_frames:
                act[j, k] = score
        return [act[None, :, :]]


def _write_parts(
    folder: Path,
    drums: np.ndarray,
    *,
    other: np.ndarray | None = None,
    beats: list[dict] | None = None,
    chunk_seconds: float = 5.0,
) -> Path:
    step = int(chunk_seconds * RATE)
    for name, wave in [("drums", drums)] + ([("other", other)] if other is not None else []):
        part_dir = folder / name
        part_dir.mkdir(parents=True, exist_ok=True)
        for idx, start in enumerate(range(0, max(1, len(wave)), step)):
            seg = wave[start : start + step]
            stereo = np.column_stack((seg, seg))
            sf.write(part_dir / f"{idx:04d}.flac", stereo, RATE, subtype="PCM_16")
    if beats is not None:
        (folder / "beats.json").write_text(json.dumps(beats), encoding="utf-8")
    return folder


def _pulse_wave(duration_s: float, pulses: list[tuple[float, float]]) -> np.ndarray:
    wave = np.zeros(int(round(duration_s * RATE)), dtype=np.float32)
    win = int(0.05 * RATE)
    for t, amp in pulses:
        i0 = int(round(t * RATE))
        i1 = min(len(wave), i0 + win)
        if i0 < i1:
            wave[i0:i1] += amp
    return wave


def test_silence_returns_empty_hits_and_few_doubt(tmp_path: Path):
    wave = np.zeros(RATE * 4, dtype=np.float32)
    beats = [{"t": i * 0.5, "down": i % 4 == 0} for i in range(9)]
    parts = _write_parts(tmp_path, wave, beats=beats)

    raw = find(parts, tmp_path, session=FakeSession([]))
    assert raw["format"] == 1
    assert raw["hits"] == []
    assert raw["doubt"] == "few"


def test_short_song_under_one_window():
    wave = np.zeros(RATE * 3, dtype=np.float32)
    sess = FakeSession([(0.50, 0, 0.90), (1.00, 1, 0.85), (1.50, 3, 0.80)])
    hits = detect_wave(wave, sess)
    assert len(sess.calls) == 1
    assert [(round(t, 2), k) for t, k, _ in hits] == [(0.50, "kick"), (1.00, "snare"), (1.50, "hihat")]


def test_hit_on_window_boundary_counted_once():
    # 35s song -> window 0 covers [0, 31s] (keeps [0, 30s)), window 1 covers [29s, 35s] (keeps [30s, 35s)).
    # Place a kick right at t = 30.00s: in window 0 it's local 30.00s, in window 1 it's local 1.00s.
    wave = np.zeros(RATE * 35, dtype=np.float32)
    sess = FakeSession(by_call=[[(30.00, 0, 0.92)], [(1.00, 0, 0.92)]])
    hits = detect_wave(wave, sess)
    assert len(sess.calls) == 2
    assert len(hits) == 1
    assert abs(hits[0][0] - 30.00) < 0.001
    assert hits[0][1] == "kick"


def test_combining_adds_only_mix_hihats_and_records_agreement():
    drums_hits = [(1.00, "kick", 0.90), (1.50, "snare", 0.80), (2.00, "hihat", 0.60)]
    mix_hits = [
        (1.02, "kick", 0.88),     # matches drums kick within 50ms
        (1.50, "snare", 0.70),    # matches drums snare
        (1.75, "snare", 0.95),    # extra snare in mix -> MUST NOT be added
        (2.03, "hihat", 0.85),    # matches drums hihat within 50ms -> deduped, takes max score
        (2.50, "hihat", 0.82),    # missing from drums -> MUST be added from mix
        (3.00, "cymbal", 0.90),   # extra cymbal in mix -> MUST NOT be added
    ]
    combined = combine_hearings(drums_hits, mix_hits)
    kinds_and_src = [(round(h["t"], 2), h["kind"], h["src"]) for h in combined]
    assert kinds_and_src == [
        (1.00, "kick", "both"),
        (1.50, "snare", "both"),
        (2.00, "hihat", "both"),
        (2.50, "hihat", "mix"),
    ]
    assert combined[2]["raw"] == pytest.approx(0.85)


def test_doubt_detects_soft_and_few_and_clear_kit():
    beats = [{"t": i * 0.5, "down": i % 4 == 0} for i in range(41)]  # 10 bars (20s)
    # 1. Soft hi-hats (>50% of notes, >15 dB below kick)
    kick_times = [i * 2.0 for i in range(10)]
    hh_times = [i * 0.5 + 0.25 for i in range(30)]
    wave_soft = _pulse_wave(21.0, [(t, 0.5) for t in kick_times] + [(t, 0.02) for t in hh_times])
    hits_soft = [{"t": t, "kind": "kick"} for t in kick_times] + [{"t": t, "kind": "hihat"} for t in hh_times]
    loud_soft = measure_loudness(wave_soft, hits_soft)
    assert loud_soft["kick"] - loud_soft["hihat"] >= 15.0
    assert detect_doubt(hits_soft, loud_soft, beats) == "soft"

    # 2. Few: no snare and no hihat (e.g. orchestral timpani/bass drum)
    hits_no_sh = [{"t": i * 1.0, "kind": "kick"} for i in range(16)]
    assert detect_doubt(hits_no_sh, {"kick": -10.0}, beats) == "few"

    # 3. Few: notes in fewer than 8 bars
    hits_short = [{"t": i * 0.5, "kind": "snare"} for i in range(8)]  # only 2 bars
    assert detect_doubt(hits_short, {"snare": -10.0}, beats) == "few"

    # 4. Clear ordinary drum kit: not doubtful
    wave_ok = _pulse_wave(21.0, [(t, 0.5) for t in kick_times] + [(t, 0.25) for t in hh_times])
    loud_ok = measure_loudness(wave_ok, hits_soft)
    assert detect_doubt(hits_soft, loud_ok, beats) is None


def test_find_produces_valid_raw_schema_and_cli_atomic(tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    beats = [{"t": i * 0.5, "down": i % 4 == 0} for i in range(41)]
    kick_times = [i * 2.0 for i in range(10)]
    snare_times = [i * 2.0 + 1.0 for i in range(10)]
    wave = _pulse_wave(21.0, [(t, 0.5) for t in kick_times] + [(t, 0.4) for t in snare_times])
    parts = _write_parts(tmp_path / "parts", wave, other=np.zeros_like(wave), beats=beats)
    events = [(t, 0, 0.90) for t in kick_times] + [(t, 1, 0.85) for t in snare_times]

    monkeypatch.setattr(find_hits, "load_session", lambda _m: FakeSession(events))
    out_json = tmp_path / "out.json"
    rc = main([str(parts), str(out_json), str(tmp_path), "cpu", "1536"])
    assert rc == 0
    assert not out_json.with_name(out_json.name + ".part").exists()

    payload = json.loads(out_json.read_text(encoding="utf-8"))
    assert set(payload) == {"raw", "seconds", "peakMiB"}
    raw = payload["raw"]
    assert raw["format"] == 1
    assert raw["doubt"] is None
    assert len(raw["hits"]) == 20
    times = [h[0] for h in raw["hits"]]
    assert times == sorted(times)
    for t, kind, strength, sure in raw["hits"]:
        assert 0.0 <= t <= 21.0
        assert kind in KINDS
        assert 0.0 <= strength <= 1.0
        assert 0.0 <= sure <= 1.0


def test_cli_returns_out_of_memory_exit_code(tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    def boom(_parts: Path, _models: Path):
        raise MemoryError("oom")

    monkeypatch.setattr(find_hits, "find", boom)
    rc = main([str(tmp_path), str(tmp_path / "out.json"), str(tmp_path), "cpu", "1536"])
    assert rc == OUT_OF_MEMORY
    assert not (tmp_path / "out.json").exists()


def test_lookup_sure_distinguishes_both_mix_and_drums():
    assert find_hits.lookup_sure("snare", 0.55, "both") == pytest.approx(0.70)
    assert find_hits.lookup_sure("snare", 0.54, "both") < 0.70
    assert find_hits.lookup_sure("hihat", 0.50, "mix") == pytest.approx(0.70)
    assert find_hits.lookup_sure("hihat", 0.49, "mix") < 0.70
    assert find_hits.lookup_sure("snare", 0.70, "drums") < 0.70
    assert find_hits.lookup_sure("snare", 0.90, "drums") >= 0.70
    assert find_hits.lookup_sure("kick", 0.99, "both") == pytest.approx(0.99)
    assert find_hits.lookup_sure("kick", 0.05, "drums") == 0.0


def test_peak_rss_works_without_resource(monkeypatch: pytest.MonkeyPatch):
    monkeypatch.setitem(sys.modules, "resource", None)
    peak = peak_rss_mib()
    assert isinstance(peak, int) and peak >= 0


def _kit(kicks: int, snares: int, toms: int) -> list[dict]:
    return (
        [{"t": i * 1.0, "kind": "kick"} for i in range(kicks)]
        + [{"t": i * 1.0 + 0.5, "kind": "snare"} for i in range(snares)]
        + [{"t": i * 0.5 + 0.25, "kind": "tom"} for i in range(toms)]
    )


@pytest.mark.parametrize(
    ("kicks", "snares", "toms", "doubt"),
    [
        (10, 8, 24, "few"),  # hand drums: more toms than snares, and many of them
        (20, 20, 20, None),  # many toms, but as many snares
        (30, 8, 10, None),  # more toms than snares, but few toms in the whole song
        (22, 8, 10, None),  # exactly a quarter toms
    ],
)
def test_more_toms_than_snares_is_doubtful(kicks: int, snares: int, toms: int, doubt: str | None):
    beats = [{"t": i * 0.5, "down": i % 4 == 0} for i in range(81)]
    loud = {"kick": -10.0, "snare": -11.0, "tom": -10.5}
    assert detect_doubt(_kit(kicks, snares, toms), loud, beats) == doubt


def test_more_doubt_rules_can_be_given():
    beats = [{"t": i * 0.5, "down": i % 4 == 0} for i in range(81)]
    hits = _kit(20, 20, 0)
    loud = {"kick": -10.0, "snare": -11.0}
    assert detect_doubt(hits, loud, beats) is None
    assert detect_doubt(hits, loud, beats, rules=(*find_hits.DOUBT_RULES, lambda _ctx: "few")) == "few"


def test_cli_treats_runtime_alloc_error_as_out_of_memory(tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    def boom(_parts: Path, _models: Path):
        raise RuntimeError("Failed to allocate memory for requested buffer")

    monkeypatch.setattr(find_hits, "find", boom)
    rc = main([str(tmp_path), str(tmp_path / "out.json"), str(tmp_path), "cpu", "1536"])
    assert rc == OUT_OF_MEMORY
    assert not (tmp_path / "out.json").exists()


def test_find_hits_runs_as_standalone_script_without_pythonpath():
    import os
    import subprocess

    script = Path(find_hits.__file__).resolve()
    env = {k: v for k, v in os.environ.items() if k != "PYTHONPATH"}
    res = subprocess.run(
        [sys.executable, str(script)],
        cwd=str(script.parent),
        env=env,
        capture_output=True,
        text=True,
        timeout=10,
        check=False,
    )
    # Exits with usage error rather than ModuleNotFoundError when launched as a direct script.
    assert "Usage: find_hits.py" in res.stderr
    assert "ModuleNotFoundError" not in res.stderr
