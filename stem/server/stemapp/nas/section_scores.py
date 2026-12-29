"""Measures section-finding models against checked lists for the owner."""

import json
import math
from bisect import bisect_right
from collections import defaultdict
from collections.abc import Sequence
from dataclasses import dataclass
from typing import Any

from stemapp.nas.db import Database
from stemapp.nas.library import Library, youtube_of
from stemapp.nas.section_rules import RULES, shown
from stemapp.nas.sections import HITS_PREFIX, MOST_TRIES

MIN_SONGS = 20
MIN_FIX_DIFF = 1.0
MIN_WIN_SHARE = 2 / 3
FALLBACK_TOLERANCE_S = 2.0

_EPS = 1e-9
_INSTRUMENTAL_KINDS = frozenset({"solo", "inst", "break"})
_MODEL_NAMES = {"songformer": "SongFormer", "allinone": "All-in-one"}
_MODEL_ORDER = {"songformer": 0, "allinone": 1}


@dataclass(frozen=True)
class SongRow:
    song_id: str
    video: str | None
    duration: float
    beats: list[dict[str, Any]]


@dataclass(frozen=True)
class RunRow:
    song_id: str
    model: str
    version: str
    raw: dict[str, Any]
    shown: list[dict[str, Any]] | None
    rules: int | None
    made: float


@dataclass(frozen=True)
class ListRow:
    person_id: int | None
    song_id: str
    sections: list[dict[str, Any]]
    checked: float | None
    changed_at: float
    saved: float


@dataclass(frozen=True)
class LiveSongRow:
    song_id: str
    video: str | None
    status: str
    exhausted: bool = False


@dataclass(frozen=True)
class ListScore:
    starts: float
    found: float
    missed: float
    extra: float
    named: float
    fixes: float


def _canonical_kind(kind: str) -> str:
    return "inst" if kind in _INSTRUMENTAL_KINDS else kind


def _bar_starts(beats: list[dict[str, Any]], duration: float) -> list[float]:
    return sorted(
        {
            float(beat["t"])
            for beat in beats
            if isinstance(beat, dict)
            and beat.get("down")
            and type(beat.get("t")) in (int, float)
            and math.isfinite(beat["t"])
            and 0.0 <= float(beat["t"]) < duration
        }
    )


def _bar_position(t: float, bars: list[float]) -> float:
    """Continuous bar index, extrapolating linearly outside the first and last downbeat."""
    pos = bisect_right(bars, t)
    idx = min(max(pos - 1, 0), len(bars) - 2)
    return idx + (t - bars[idx]) / (bars[idx + 1] - bars[idx])


def _match_starts(
    truth_parts: list[dict[str, Any]],
    pred_parts: list[dict[str, Any]],
    bars: list[float],
) -> list[tuple[int, int]]:
    """Maximum-cardinality, minimum-distance 1-to-1 matching of non-first starts."""
    t_parts = truth_parts[1:]
    p_parts = pred_parts[1:]
    n, m = len(t_parts), len(p_parts)
    if n == 0 or m == 0:
        return []

    if len(bars) >= 2:
        t_pos = [_bar_position(float(part["start"]), bars) for part in t_parts]
        p_pos = [_bar_position(float(part["start"]), bars) for part in p_parts]
        tol = 1.0 + _EPS
    else:
        t_pos = [float(part["start"]) for part in t_parts]
        p_pos = [float(part["start"]) for part in p_parts]
        tol = FALLBACK_TOLERANCE_S + _EPS

    # Sorted 1D starts always admit a non-crossing optimal matching.
    dp: list[list[tuple[int, float]]] = [[(0, 0.0)] * (m + 1) for _ in range(n + 1)]
    choice: list[list[int]] = [[0] * (m + 1) for _ in range(n + 1)]

    for i in range(1, n + 1):
        for j in range(1, m + 1):
            best = dp[i - 1][j]
            pick = 1
            if dp[i][j - 1] > best:
                best = dp[i][j - 1]
                pick = 2
            dist = abs(t_pos[i - 1] - p_pos[j - 1])
            if dist <= tol:
                prev_matches, prev_neg_dist = dp[i - 1][j - 1]
                cand = (prev_matches + 1, prev_neg_dist - dist)
                if cand > best:
                    best = cand
                    pick = 3
            dp[i][j] = best
            choice[i][j] = pick

    matches: list[tuple[int, int]] = []
    i, j = n, m
    while i > 0 and j > 0:
        pick = choice[i][j]
        if pick == 3:
            matches.append((i, j))
            i -= 1
            j -= 1
        elif pick == 1:
            i -= 1
        else:
            j -= 1
    matches.reverse()
    return matches


def _intervals(sections: list[dict[str, Any]], duration: float) -> list[tuple[float, float, str]]:
    result: list[tuple[float, float, str]] = []
    for idx, part in enumerate(sections):
        start = 0.0 if idx == 0 else max(0.0, min(float(part["start"]), duration))
        end = float(sections[idx + 1]["start"]) if idx + 1 < len(sections) else duration
        end = max(start, min(end, duration))
        if end > start:
            result.append((start, end, _canonical_kind(str(part["kind"]))))
    return result


def _right_name_share(truth_parts: list[dict[str, Any]], pred_parts: list[dict[str, Any]], duration: float) -> float:
    if duration <= 0.0 or not truth_parts or not pred_parts:
        return 0.0
    t_iv = _intervals(truth_parts, duration)
    p_iv = _intervals(pred_parts, duration)
    matched = 0.0
    i = j = 0
    while i < len(t_iv) and j < len(p_iv):
        t0, t1, tk = t_iv[i]
        p0, p1, pk = p_iv[j]
        overlap = min(t1, p1) - max(t0, p0)
        if overlap > 0.0 and tk == pk:
            matched += overlap
        if t1 <= p1:
            i += 1
        else:
            j += 1
    return matched / duration


def score_list(
    truth: list[dict[str, Any]],
    pred: list[dict[str, Any]],
    beats: list[dict[str, Any]],
    duration: float,
) -> ListScore:
    """Measures one model's shown list against one person's checked list."""
    bars = _bar_starts(beats, duration)
    matches = _match_starts(truth, pred, bars)
    starts = max(0, len(truth) - 1)
    pred_starts = max(0, len(pred) - 1)
    found = len(matches)
    missed = starts - found
    extra = pred_starts - found
    wrong_names = sum(
        1
        for ti, pi in matches
        if _canonical_kind(str(truth[ti]["kind"])) != _canonical_kind(str(pred[pi]["kind"]))
    )
    named = _right_name_share(truth, pred, duration)
    return ListScore(
        starts=float(starts),
        found=float(found),
        missed=float(missed),
        extra=float(extra),
        named=named,
        fixes=float(missed + extra + wrong_names),
    )


def _run_shown(run: RunRow, song: SongRow) -> list[dict[str, Any]]:
    if run.shown and run.rules == RULES:
        return run.shown
    return shown(run.raw, song.beats, song.duration)


def _average_scores(items: list[ListScore]) -> ListScore:
    n = len(items)
    return ListScore(
        starts=sum(s.starts for s in items) / n,
        found=sum(s.found for s in items) / n,
        missed=sum(s.missed for s in items) / n,
        extra=sum(s.extra for s in items) / n,
        named=sum(s.named for s in items) / n,
        fixes=sum(s.fixes for s in items) / n,
    )


def _verdict(
    ordered_versions: list[tuple[str, str]],
    song_averages: dict[tuple[str, str], dict[tuple[str, str], ListScore]],
) -> str:
    sf_mv = next((mv for mv in ordered_versions if mv[0] == "songformer"), None)
    ai_mv = next((mv for mv in ordered_versions if mv[0] == "allinone"), None)
    if sf_mv is None or ai_mv is None:
        return f"0 of {MIN_SONGS} songs checked and done by both models. Too early to tell."

    sf_scores = song_averages[sf_mv]
    ai_scores = song_averages[ai_mv]
    shared = sorted(set(sf_scores) & set(ai_scores))
    n = len(shared)
    if n < MIN_SONGS:
        return f"{n} of {MIN_SONGS} songs checked and done by both models. Too early to tell."

    sf_avg = sum(sf_scores[key].fixes for key in shared) / n
    ai_avg = sum(ai_scores[key].fixes for key in shared) / n
    sf_wins = sum(1 for key in shared if sf_scores[key].fixes < ai_scores[key].fixes - _EPS)
    ai_wins = sum(1 for key in shared if ai_scores[key].fixes < sf_scores[key].fixes - _EPS)
    differ = sf_wins + ai_wins

    if differ > 0 and ai_avg - sf_avg >= MIN_FIX_DIFF - _EPS and sf_wins / differ >= MIN_WIN_SHARE - _EPS:
        return f"{_MODEL_NAMES['songformer']} is better."
    if differ > 0 and sf_avg - ai_avg >= MIN_FIX_DIFF - _EPS and ai_wins / differ >= MIN_WIN_SHARE - _EPS:
        return f"{_MODEL_NAMES['allinone']} is better."
    return "Too close to call."


def score_all(
    songs: Sequence[SongRow],
    runs: Sequence[RunRow],
    lists: Sequence[ListRow],
    live: Sequence[LiveSongRow] = (),
) -> dict[str, Any]:
    """Computes owner-only comparison numbers from plain rows."""
    songs_by_id = {song.song_id: song for song in songs}
    video_by_id: dict[str, str] = {}
    for live_song in live:
        if live_song.video:
            video_by_id[live_song.song_id] = live_song.video
    for song in songs:
        if song.video:
            video_by_id[song.song_id] = song.video

    def key_of(song_id: str) -> tuple[str, str]:
        video = video_by_id.get(song_id)
        return ("video", video) if video else ("song", song_id)

    section_runs = [run for run in runs if run.model != "drums" and not run.model.startswith(HITS_PREFIX)]
    runs_by_song: dict[str, list[RunRow]] = defaultdict(list)
    sf_runs_by_song: dict[str, list[RunRow]] = defaultdict(list)
    latest_made: dict[tuple[str, str], float] = {}
    for run in section_runs:
        runs_by_song[run.song_id].append(run)
        if run.model == "songformer":
            sf_runs_by_song[run.song_id].append(run)
        mv = (run.model, run.version)
        latest_made[mv] = max(latest_made.get(mv, float("-inf")), run.made)

    checked_keys: set[tuple[str, str]] = {key_of(row.song_id) for row in lists if row.checked is not None}
    started_keys: set[tuple[str, str]] = {key_of(row.song_id) for row in lists if row.checked is None} - checked_keys
    untouched_keys: set[tuple[str, str]] = set()
    waiting_keys: set[tuple[str, str]] = set()

    for live_song in live:
        key = key_of(live_song.song_id)
        if key in checked_keys or key in started_keys:
            continue
        sf_runs = sf_runs_by_song.get(live_song.song_id, [])
        if sf_runs:
            newest_sf = max(sf_runs, key=lambda r: (r.made, r.version))
            song_row = songs_by_id.get(live_song.song_id)
            if song_row is not None and _run_shown(newest_sf, song_row):
                untouched_keys.add(key)
        elif live_song.status != "failed" and not live_song.exhausted:
            waiting_keys.add(key)
    waiting_keys -= untouched_keys

    # Keep only each person's latest checked list per song; removed people (person_id=None) stay distinct.
    latest_by_song_person: dict[tuple[str, str], dict[int, ListRow]] = defaultdict(dict)
    anonymous_by_song: dict[tuple[str, str], list[ListRow]] = defaultdict(list)
    for row in lists:
        if row.checked is None:
            continue
        key = key_of(row.song_id)
        if row.person_id is None:
            anonymous_by_song[key].append(row)
        else:
            prev = latest_by_song_person[key].get(row.person_id)
            if prev is None or (row.checked, row.changed_at, row.saved) > (prev.checked, prev.changed_at, prev.saved):
                latest_by_song_person[key][row.person_id] = row

    per_mv_song: dict[tuple[str, str], dict[tuple[str, str], list[ListScore]]] = defaultdict(lambda: defaultdict(list))
    for key in checked_keys:
        effective = list(latest_by_song_person[key].values()) + anonymous_by_song[key]
        for row in effective:
            song_row = songs_by_id.get(row.song_id)
            if song_row is None:
                continue
            for run in runs_by_song.get(row.song_id, ()):
                pred = _run_shown(run, song_row)
                per_mv_song[(run.model, run.version)][key].append(
                    score_list(row.sections, pred, song_row.beats, song_row.duration)
                )

    song_averages: dict[tuple[str, str], dict[tuple[str, str], ListScore]] = {
        mv: {key: _average_scores(items) for key, items in song_map.items()}
        for mv, song_map in per_mv_song.items()
    }

    ordered_versions = sorted(song_averages, key=lambda mv: (latest_made[mv], mv[1]), reverse=True)
    ordered_versions.sort(key=lambda mv: (_MODEL_ORDER.get(mv[0], 99), mv[0]))

    models_out: list[dict[str, Any]] = []
    for mv in ordered_versions:
        vals = list(song_averages[mv].values())
        n_songs = len(vals)
        models_out.append(
            {
                "model": mv[0],
                "version": mv[1],
                "songs": n_songs,
                "starts": sum(s.starts for s in vals),
                "found": sum(s.found for s in vals),
                "missed": sum(s.missed for s in vals),
                "extra": sum(s.extra for s in vals),
                "named": sum(s.named for s in vals) / n_songs,
                "fixes": sum(s.fixes for s in vals) / n_songs,
            }
        )

    return {
        "songs": {
            "checked": len(checked_keys),
            "started": len(started_keys),
            "untouched": len(untouched_keys),
            "waiting": len(waiting_keys),
        },
        "models": models_out,
        "verdict": _verdict(ordered_versions, song_averages),
    }


def read_scores(database: Database, library: Library) -> dict[str, Any]:
    """Reads section rows from the database and library and computes comparison numbers."""
    library_songs = library.list()
    with database.read() as db:
        song_rows = db.execute("SELECT song_id, video, duration, beats FROM section_songs").fetchall()
        run_rows = db.execute(
            "SELECT song_id, model, version, raw, shown, rules, made FROM section_runs "
            "WHERE model != 'drums' AND model NOT LIKE 'hits.%'"
        ).fetchall()
        list_rows = db.execute(
            "SELECT person_id, song_id, list, checked, changed_at, saved FROM section_lists"
        ).fetchall()
        try_rows = db.execute("SELECT song_id, tries FROM section_tries WHERE model = 'songformer'").fetchall()

    tries_by_song: dict[str, list[int]] = defaultdict(list)
    for row in try_rows:
        tries_by_song[row["song_id"]].append(int(row["tries"]))

    songs = [
        SongRow(
            song_id=row["song_id"],
            video=row["video"],
            duration=float(row["duration"]),
            beats=json.loads(row["beats"]) if row["beats"] else [],
        )
        for row in song_rows
    ]
    runs = [
        RunRow(
            song_id=row["song_id"],
            model=row["model"],
            version=row["version"],
            raw=json.loads(row["raw"]),
            shown=json.loads(row["shown"]) if row["shown"] else None,
            rules=row["rules"],
            made=float(row["made"]),
        )
        for row in run_rows
    ]
    lists = [
        ListRow(
            person_id=row["person_id"],
            song_id=row["song_id"],
            sections=json.loads(row["list"]),
            checked=float(row["checked"]) if row["checked"] is not None else None,
            changed_at=float(row["changed_at"]),
            saved=float(row["saved"]),
        )
        for row in list_rows
    ]
    live = [
        LiveSongRow(
            song_id=song["id"],
            video=youtube_of(song),
            status=song["status"],
            exhausted=bool(tries_by_song.get(song["id"]))
            and all(count >= MOST_TRIES for count in tries_by_song[song["id"]]),
        )
        for song in library_songs
    ]
    return score_all(songs, runs, lists, live)
