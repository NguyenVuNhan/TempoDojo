import ast
import json
from pathlib import Path

import pytest

from stemapp.nas.section_rules import KINDS, RULES, shown

FIXTURE = Path(__file__).resolve().parent / "fixtures" / "sections.json"
RULES_SOURCE = Path(__file__).resolve().parents[2] / "stemapp" / "nas" / "section_rules.py"


def _bars(times: list[float]) -> list[dict]:
    """Builds repaired beats with intermediate off-beats to confirm only `down` beats act as bar starts."""
    beats: list[dict] = []
    for i, t in enumerate(times):
        beats.append({"t": t, "down": True})
        if i + 1 < len(times):
            mid = round((t + times[i + 1]) / 2, 4)
            beats.append({"t": mid, "down": False})
    return beats


def _assert_valid_shown(parts: list[dict]) -> None:
    assert [part["id"] for part in parts] == [f"s{i}" for i in range(1, len(parts) + 1)]
    if not parts:
        return
    assert parts[0]["start"] == 0.0
    for prev, cur in zip(parts, parts[1:]):
        assert cur["start"] > prev["start"]
    for part in parts:
        assert part["kind"] in KINDS
        if "name" in part:
            assert isinstance(part["name"], str) and part["name"].strip()


def test_rules_version_and_no_numpy_import():
    assert RULES == 1
    tree = ast.parse(RULES_SOURCE.read_text(encoding="utf-8"))
    imported = set()
    for node in ast.walk(tree):
        if isinstance(node, ast.Import):
            imported.update(alias.name.split(".")[0] for alias in node.names)
        elif isinstance(node, ast.ImportFrom) and node.module:
            imported.add(node.module.split(".")[0])
    assert "numpy" not in imported


def test_fixture_matches_result2_starts_and_kinds():
    songs = json.loads(FIXTURE.read_text(encoding="utf-8"))
    assert len(songs) == 4

    for song in songs:
        beats = _bars(song["barStarts"])
        for model in ("C", "A"):
            raw = song[model]["raw"]
            expected = song[model]["shown"]

            got = shown({"segments": raw}, beats, song["duration"])
            assert got == shown(raw, beats, song["duration"])
            _assert_valid_shown(got)

            assert len(got) == len(expected), (song["id"], model)
            assert got[0]["start"] == 0.0
            assert [part["start"] for part in got[1:]] == [row["start"] for row in expected[1:]], (song["id"], model)
            expected_kinds = ["prechorus" if row["label"] == "pre-chorus" else row["label"] for row in expected]
            assert [part["kind"] for part in got] == expected_kinds, (song["id"], model)
            assert all("name" not in part for part in got)


def test_label_mapping_prechorus_known_and_unknown():
    beats = _bars([float(i * 2) for i in range(1, 25)])
    raw = {
        "segments": [
            {"start": 0.0, "end": 10.0, "label": "Pre-Chorus"},
            {"start": 10.0, "end": 20.0, "label": "other"},
            {"start": 20.0, "end": 30.0, "label": "Guitar Riff"},
            {"start": 30.0, "end": 48.0, "label": "outro"},
        ]
    }
    got = shown(raw, beats, 50.0)
    _assert_valid_shown(got)
    assert got == [
        {"id": "s1", "start": 0.0, "kind": "prechorus"},
        {"id": "s2", "start": 10.0, "kind": "other"},
        {"id": "s3", "start": 20.0, "kind": "other", "name": "Guitar Riff"},
        {"id": "s4", "start": 30.0, "kind": "outro"},
    ]


def test_silence_start_and_end_join_neighbours_even_when_long():
    # 2 seconds per bar -> 10 s is 5 bars (>= 4 bars), so only the filler rule joins them.
    beats = _bars([float(i * 2) for i in range(1, 30)])
    raw = {
        "segments": [
            {"start": 0.0, "end": 10.0, "label": "start"},
            {"start": 10.0, "end": 20.0, "label": "verse"},
            {"start": 20.0, "end": 32.0, "label": "silence"},
            {"start": 32.0, "end": 46.0, "label": "chorus"},
            {"start": 46.0, "end": 60.0, "label": "end"},
        ]
    }
    got = shown(raw, beats, 60.0)
    _assert_valid_shown(got)
    assert got == [
        {"id": "s1", "start": 0.0, "kind": "verse"},
        {"id": "s2", "start": 32.0, "kind": "chorus"},
    ]


@pytest.mark.parametrize(
    "segments",
    [
        [],
        [{"start": 0.0, "end": 20.0, "label": "silence"}],
        [{"start": 0.0, "end": 2.0, "label": "start"}, {"start": 2.0, "end": 20.0, "label": "end"}],
    ],
)
def test_empty_or_only_fillers_returns_empty(segments):
    beats = _bars([float(i * 2) for i in range(1, 10)])
    assert shown({"segments": segments}, beats, 20.0) == []
    assert shown({"segments": segments}, [], 20.0) == []


def test_short_parts_under_four_bars_prefer_like_labelled_next_else_previous():
    # Bars at 2, 4, 6, ..., 44 (22 bars).
    beats = _bars([float(i * 2) for i in range(1, 23)])
    # Bars: 0..2 intro (2 bars, joins next -> verse), 2..8 verse (6 bars),
    # 8..10 chorus (2 bars, next is chorus -> joins next), 10..16 chorus (6 bars),
    # 16..18 bridge (2 bars, next is outro != bridge -> joins previous chorus), 18..22 outro (4 bars).
    raw = {
        "segments": [
            {"start": 0.0, "end": 6.0, "label": "intro"},
            {"start": 6.0, "end": 18.0, "label": "verse"},
            {"start": 18.0, "end": 22.0, "label": "chorus"},
            {"start": 22.0, "end": 34.0, "label": "chorus"},
            {"start": 34.0, "end": 38.0, "label": "bridge"},
            {"start": 38.0, "end": 46.0, "label": "outro"},
        ]
    }
    got = shown(raw, beats, 46.0)
    _assert_valid_shown(got)
    assert got == [
        {"id": "s1", "start": 0.0, "kind": "verse"},
        {"id": "s2", "start": 18.0, "kind": "chorus"},
        {"id": "s3", "start": 38.0, "kind": "outro"},
    ]


@pytest.mark.parametrize("beats", [[], _bars([float(i * 2) for i in range(1, 900)])])
def test_a_long_recording_has_at_most_as_many_parts_as_the_app_may_send_back(beats):
    raw = {"segments": [{"start": i * 20.0, "end": (i + 1) * 20.0, "label": ("verse", "chorus")[i % 2]} for i in range(90)]}
    got = shown(raw, beats, 1800.0)
    _assert_valid_shown(got)
    assert len(got) == 60


def test_adjacent_same_kind_parts_of_four_or_more_bars_stay_separate():
    beats = _bars([float(i * 2) for i in range(1, 17)])
    raw = {
        "segments": [
            {"start": 0.0, "end": 16.0, "label": "verse"},
            {"start": 16.0, "end": 34.0, "label": "verse"},
        ]
    }
    got = shown(raw, beats, 34.0)
    _assert_valid_shown(got)
    assert got == [
        {"id": "s1", "start": 0.0, "kind": "verse"},
        {"id": "s2", "start": 16.0, "kind": "verse"},
    ]


@pytest.mark.parametrize("beats", [[], [{"t": 1.0, "down": False}, {"t": 2.0, "down": False}]])
def test_without_beats_keeps_model_times_with_eight_second_minimum(beats):
    raw = {
        "segments": [
            {"start": 0.0, "end": 3.0, "label": "silence"},
            {"start": 3.0, "end": 12.5, "label": "intro"},   # 12.5 s after joining silence -> kept
            {"start": 12.5, "end": 18.0, "label": "verse"},  # 5.5 s < 8 s, next is verse -> joins next
            {"start": 18.0, "end": 30.2, "label": "verse"},  # becomes 12.5..30.2 (17.7 s)
            {"start": 30.2, "end": 35.0, "label": "break"},  # 4.8 s < 8 s, next is chorus -> joins prev verse
            {"start": 35.0, "end": 50.0, "label": "chorus"}, # 15.0 s
            {"start": 50.0, "end": 62.0, "label": "end"},    # joins chorus
            {"start": 62.0, "end": 62.5, "label": "outro"},  # at/past duration -> dropped
        ]
    }
    got = shown(raw, beats, 60.0)
    _assert_valid_shown(got)
    assert got == [
        {"id": "s1", "start": 0.0, "kind": "intro"},
        {"id": "s2", "start": 12.5, "kind": "verse"},
        {"id": "s3", "start": 35.0, "kind": "chorus"},
    ]
