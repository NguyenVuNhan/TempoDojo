"""Comparison scores for section-finding models and the owner-only /api/sections route."""

import json
from types import SimpleNamespace

import pytest
from fastapi import HTTPException

from conftest import KEY
from stemapp.nas.people import Person
from stemapp.nas.routes_people import owner_only
from stemapp.nas.section_rules import RULES
from stemapp.nas.section_scores import (
    MIN_FIX_DIFF,
    MIN_SONGS,
    MIN_WIN_SHARE,
    ListRow,
    LiveSongRow,
    RunRow,
    SongRow,
    score_all,
    score_list,
)

# 120 BPM (0.5 s/beat, 2.0 s/bar) -> bar starts at 0, 2, 4, ..., 58 s.
BEATS_120 = [{"t": i * 0.5, "down": i % 4 == 0} for i in range(120)]
DURATION = 60.0


def sec(start: float, kind: str, idx: int, name: str | None = None) -> dict:
    item: dict = {"id": f"s{idx}", "start": start, "kind": kind}
    if name is not None:
        item["name"] = name
    return item


def make_list(*parts: tuple[float, str] | tuple[float, str, str]) -> list[dict]:
    return [sec(p[0], p[1], idx, p[2] if len(p) > 2 else None) for idx, p in enumerate(parts, start=1)]


def raw_from(*segments: tuple[float, float, str]) -> dict:
    return {"segments": [{"start": s, "end": e, "label": label} for s, e, label in segments]}


def test_known_numbers_by_hand():
    # Truth: 0..16 intro, 16..32 verse, 32..48 chorus, 48..60 solo (3 non-first starts).
    # Pred:  0..18 intro, 18..32 verse (within 1 bar of 16), 32..40 bridge (exact, wrong kind),
    #        40..48 chorus (extra), 48..60 inst (exact, matches solo as same kind).
    truth = make_list((0.0, "intro"), (16.0, "verse"), (32.0, "chorus"), (48.0, "solo"))
    pred = make_list((0.0, "intro"), (18.0, "verse"), (32.0, "bridge"), (40.0, "chorus"), (48.0, "inst"))

    got = score_list(truth, pred, BEATS_120, DURATION)
    assert got.starts == 3
    assert got.found == 3
    assert got.missed == 0
    assert got.extra == 1
    assert got.fixes == 2  # 0 missed + 1 extra + 1 wrong name at 32.0
    # Right name time: [0,16]=16 + [18,32]=14 + [40,48]=8 + [48,60]=12 = 50 / 60.
    assert got.named == pytest.approx(50.0 / 60.0)

    # Break also counts the same as solo and inst, and first part counts for named but not starts/fixes.
    truth2 = make_list((0.0, "intro"), (20.0, "break"), (40.0, "outro"))
    pred2 = make_list((0.0, "verse"), (20.0, "inst"))  # wrong first kind, missed 40.0
    got2 = score_list(truth2, pred2, BEATS_120, DURATION)
    assert (got2.starts, got2.found, got2.missed, got2.extra, got2.fixes) == (2, 1, 1, 0, 1)
    assert got2.named == pytest.approx(20.0 / 60.0)  # only [20, 40] matches


def test_each_start_used_once():
    # Two predicted starts within 1 bar of 20.0: 18.0 (1 bar away) and 20.0 (exact).
    # Only one matches (the closer one at 20.0, which has the right kind); 18.0 is extra.
    truth = make_list((0.0, "intro"), (20.0, "chorus"))
    pred = make_list((0.0, "intro"), (18.0, "verse"), (20.0, "chorus"))
    got = score_list(truth, pred, BEATS_120, DURATION)
    assert (got.starts, got.found, got.missed, got.extra, got.fixes) == (1, 1, 0, 1, 1)

    # Two truth starts within 1 bar of one predicted start: only one can be found.
    truth_close = make_list((0.0, "intro"), (19.0, "verse"), (21.0, "chorus"))
    pred_one = make_list((0.0, "intro"), (20.0, "verse"))
    got2 = score_list(truth_close, pred_one, BEATS_120, DURATION)
    assert (got2.starts, got2.found, got2.missed, got2.extra) == (2, 1, 1, 0)

    # Maximum-cardinality matching without beats (2 s tolerance):
    # T=[10.0, 11.9], P=[8.5, 10.5] -> (10.0, 8.5) and (11.9, 10.5) both match.
    truth_pair = make_list((0.0, "intro"), (10.0, "verse"), (11.9, "chorus"))
    pred_pair = make_list((0.0, "intro"), (8.5, "verse"), (10.5, "chorus"))
    got3 = score_list(truth_pair, pred_pair, [], DURATION)
    assert (got3.starts, got3.found, got3.missed, got3.extra, got3.fixes) == (2, 2, 0, 0, 0)


def test_no_beats_uses_two_second_tolerance():
    truth = make_list((0.0, "intro"), (20.0, "verse"), (40.0, "chorus"))
    pred = make_list((0.0, "intro"), (22.0, "verse"), (42.05, "chorus"))
    got = score_list(truth, pred, [], DURATION)
    assert (got.starts, got.found, got.missed, got.extra, got.fixes) == (2, 1, 1, 1, 2)

    # Single downbeat cannot define a bar length, so it also falls back to 2 seconds.
    got_one = score_list(truth, pred, [{"t": 0.0, "down": True}], DURATION)
    assert (got_one.found, got_one.missed, got_one.extra) == (1, 1, 1)


def test_empty_shown_or_older_rules_recomputed_with_shown():
    song = SongRow("s1", "vid1", DURATION, BEATS_120)
    raw = raw_from((0.0, 16.1, "intro"), (16.1, 36.2, "verse"), (36.2, 60.0, "chorus"))
    truth = make_list((0.0, "intro"), (16.0, "verse"), (36.0, "chorus"))
    runs = [
        RunRow("s1", "songformer", "sf-1", raw, shown=None, rules=None, made=100.0),
        RunRow("s1", "allinone", "ai-1", raw, shown=make_list((0.0, "outro")), rules=RULES - 1, made=110.0),
    ]
    lists = [ListRow(1, "s1", truth, checked=200.0, changed_at=200_000.0, saved=200.0)]

    result = score_all([song], runs, lists)
    assert len(result["models"]) == 2
    for item in result["models"]:
        assert (item["songs"], item["starts"], item["found"], item["missed"], item["extra"]) == (1, 2.0, 2.0, 0.0, 0.0)
        assert item["named"] == pytest.approx(1.0)
        assert item["fixes"] == pytest.approx(0.0)


def test_one_song_checked_by_three_people_weighs_same_as_one_checked_by_one():
    song_a = SongRow("sA", "vidA", DURATION, BEATS_120)
    song_b = SongRow("sB", "vidB", DURATION, BEATS_120)
    pred = make_list((0.0, "intro"), (20.0, "verse"), (40.0, "chorus"))
    runs = [
        RunRow("sA", "songformer", "sf-1", {}, shown=pred, rules=RULES, made=100.0),
        RunRow("sB", "songformer", "sf-1", {}, shown=pred, rules=RULES, made=100.0),
    ]
    # Song A: 3 people (including one removed person with person_id=None) all have 3 fixes each -> song A avg fixes = 3.
    bad_truth = make_list((0.0, "outro"), (10.0, "bridge"), (50.0, "solo"))
    # Song B: 1 person agrees completely -> song B fixes = 0.
    lists = [
        ListRow(1, "sA", bad_truth, checked=100.0, changed_at=100_000.0, saved=100.0),
        ListRow(2, "sA", bad_truth, checked=110.0, changed_at=110_000.0, saved=110.0),
        ListRow(None, "sA", bad_truth, checked=120.0, changed_at=120_000.0, saved=120.0),
        ListRow(3, "sB", pred, checked=130.0, changed_at=130_000.0, saved=130.0),
    ]

    result = score_all([song_a, song_b], runs, lists)
    assert result["songs"]["checked"] == 2
    sf = result["models"][0]
    assert sf["songs"] == 2
    # Song A: 2 missed + 2 extra = 4 fixes, named = 0. Song B: 0 fixes, named = 1.
    # Equal weight per song -> avg fixes = (4 + 0) / 2 = 2.0 (NOT (4*3 + 0) / 4 = 3.0).
    assert sf["fixes"] == pytest.approx(2.0)
    assert sf["named"] == pytest.approx(0.5)
    assert sf["starts"] == pytest.approx(4.0)
    assert sf["found"] == pytest.approx(2.0)
    assert sf["missed"] == pytest.approx(2.0)
    assert sf["extra"] == pytest.approx(2.0)


def test_two_people_who_disagree_keep_unrounded_averages():
    song = SongRow("s1", "vid1", DURATION, BEATS_120)
    pred = make_list((0.0, "intro"), (20.0, "chorus"))
    runs = [RunRow("s1", "songformer", "sf-1", {}, shown=pred, rules=RULES, made=100.0)]
    # Person 1 agrees (found=1, missed=0, extra=0, fixes=0, named=1.0).
    # Person 2 puts chorus at 30.0 (found=0, missed=1, extra=1, fixes=2, named=50/60).
    lists = [
        ListRow(1, "s1", make_list((0.0, "intro"), (20.0, "chorus")), checked=100.0, changed_at=100_000.0, saved=100.0),
        ListRow(2, "s1", make_list((0.0, "intro"), (30.0, "chorus")), checked=105.0, changed_at=105_000.0, saved=105.0),
    ]

    sf = score_all([song], runs, lists)["models"][0]
    assert sf["songs"] == 1
    assert sf["starts"] == pytest.approx(1.0)
    assert sf["found"] == pytest.approx(0.5)
    assert sf["missed"] == pytest.approx(0.5)
    assert sf["extra"] == pytest.approx(0.5)
    assert sf["fixes"] == pytest.approx(1.0)
    assert sf["named"] == pytest.approx((1.0 + 50.0 / 60.0) / 2)


def test_song_deleted_and_fetched_again():
    # Same YouTube video fetched twice (s1 deleted, s2 live).
    s1 = SongRow("s1", "same-vid", DURATION, BEATS_120)
    s2 = SongRow("s2", "same-vid", DURATION, BEATS_120)
    # Different runs on s1 vs s2.
    pred_s1 = make_list((0.0, "intro"), (20.0, "verse"))
    pred_s2 = make_list((0.0, "intro"), (30.0, "chorus"))
    runs = [
        RunRow("s1", "songformer", "sf-1", {}, shown=pred_s1, rules=RULES, made=100.0),
        RunRow("s2", "songformer", "sf-1", {}, shown=pred_s2, rules=RULES, made=200.0),
    ]
    # Person 1 checked s1 (would have 2 fixes), then checked s2 later (0 fixes against s2's run) -> only latest counts!
    # Person 2 checked s1 (0 fixes against s1's run) -> measured against s1's own run!
    lists = [
        ListRow(1, "s1", make_list((0.0, "intro"), (40.0, "outro")), checked=100.0, changed_at=100_000.0, saved=100.0),
        ListRow(1, "s2", make_list((0.0, "intro"), (30.0, "chorus")), checked=250.0, changed_at=250_000.0, saved=250.0),
        ListRow(2, "s1", make_list((0.0, "intro"), (20.0, "verse")), checked=150.0, changed_at=150_000.0, saved=150.0),
    ]
    live = [LiveSongRow("s2", "same-vid", "ready")]

    result = score_all([s1, s2], runs, lists, live)
    assert result["songs"] == {"checked": 1, "started": 0, "untouched": 0, "waiting": 0}
    sf = result["models"][0]
    assert sf["songs"] == 1
    assert sf["fixes"] == pytest.approx(0.0)
    assert sf["found"] == pytest.approx(1.0)
    assert sf["named"] == pytest.approx(1.0)


def test_twenty_lists_of_five_songs_are_five_songs():
    pred = make_list((0.0, "intro"), (20.0, "verse"))
    songs = [SongRow(f"s{i}", f"vid{i}", DURATION, BEATS_120) for i in range(5)]
    runs = [
        RunRow(f"s{i}", model, f"{model}-1", {}, shown=pred, rules=RULES, made=100.0)
        for i in range(5)
        for model in ("songformer", "allinone")
    ]
    lists = [
        ListRow(person, f"s{i}", pred, checked=100.0 + person, changed_at=100_000.0, saved=100.0)
        for i in range(5)
        for person in range(1, 5)
    ]
    assert len(lists) == 20

    result = score_all(songs, runs, lists)
    assert result["songs"]["checked"] == 5
    assert all(m["songs"] == 5 for m in result["models"])
    assert result["verdict"] == f"5 of {MIN_SONGS} songs checked and done by both models. Too early to tell."


def test_deleted_songs_waiting_untouched_and_missing_model_run():
    pred = make_list((0.0, "intro"), (20.0, "verse"))
    songs = [
        SongRow("s_del_checked", "v1", DURATION, BEATS_120),
        SongRow("s_del_started", "v2", DURATION, BEATS_120),
        SongRow("s_del_untouched", "v3", DURATION, BEATS_120),
        SongRow("s_live_untouched", "v4", DURATION, BEATS_120),
        SongRow("s_live_checked", None, DURATION, BEATS_120),
    ]
    runs = [
        # s_del_checked has only songformer (no allinone) -> counts for songformer only.
        RunRow("s_del_checked", "songformer", "sf-1", {}, shown=pred, rules=RULES, made=100.0),
        RunRow("s_del_untouched", "songformer", "sf-1", {}, shown=pred, rules=RULES, made=100.0),
        RunRow("s_live_untouched", "songformer", "sf-1", {}, shown=pred, rules=RULES, made=100.0),
        RunRow("s_live_checked", "songformer", "sf-1", {}, shown=pred, rules=RULES, made=100.0),
        RunRow("s_live_checked", "allinone", "ai-1", {}, shown=pred, rules=RULES, made=100.0),
    ]
    lists = [
        ListRow(1, "s_del_checked", pred, checked=100.0, changed_at=100_000.0, saved=100.0),
        # Also started by someone else -> still checked, not started.
        ListRow(2, "s_del_checked", pred, checked=None, changed_at=105_000.0, saved=105.0),
        ListRow(1, "s_del_started", pred, checked=None, changed_at=110_000.0, saved=110.0),
        ListRow(1, "s_live_checked", pred, checked=120.0, changed_at=120_000.0, saved=120.0),
    ]
    live = [
        LiveSongRow("s_live_untouched", "v4", "ready"),
        LiveSongRow("s_live_checked", None, "ready"),
        LiveSongRow("s_live_waiting_ready", "v5", "ready"),
        LiveSongRow("s_live_splitting", "v6", "splitting"),
        LiveSongRow("s_live_exhausted", "v7", "ready", exhausted=True),
        LiveSongRow("s_live_failed", "v8", "failed"),
    ]

    result = score_all(songs, runs, lists, live)
    assert result["songs"] == {"checked": 2, "started": 1, "untouched": 1, "waiting": 2}
    by_model = {m["model"]: m for m in result["models"]}
    assert by_model["songformer"]["songs"] == 2
    assert by_model["allinone"]["songs"] == 1
    assert result["verdict"] == f"1 of {MIN_SONGS} songs checked and done by both models. Too early to tell."


def test_no_checked_song():
    live = [LiveSongRow("s1", "v1", "ready"), LiveSongRow("s2", "v2", "waiting")]
    result = score_all([], [], [], live)
    assert result == {
        "songs": {"checked": 0, "started": 0, "untouched": 0, "waiting": 2},
        "models": [],
        "verdict": f"0 of {MIN_SONGS} songs checked and done by both models. Too early to tell.",
    }


def _make_verdict_case(per_song_fixes: list[tuple[int, int]]) -> dict:
    """Builds checked songs where songformer and allinone incur the requested integer fixes."""
    truth = make_list((0.0, "intro"), (10.0, "verse"), (20.0, "prechorus"), (30.0, "chorus"), (40.0, "bridge"), (50.0, "outro"))

    def pred_with_wrong_names(n_wrong: int) -> list[dict]:
        items = [dict(part) for part in truth]
        for k in range(1, min(n_wrong, len(items) - 1) + 1):
            items[k]["kind"] = "other"
        return items

    songs, runs, lists = [], [], []
    for i, (sf_fix, ai_fix) in enumerate(per_song_fixes):
        sid = f"s{i:02d}"
        songs.append(SongRow(sid, f"vid{i:02d}", DURATION, BEATS_120))
        runs.append(RunRow(sid, "songformer", "sf-2", {}, shown=pred_with_wrong_names(sf_fix), rules=RULES, made=200.0))
        runs.append(RunRow(sid, "allinone", "ai-1", {}, shown=pred_with_wrong_names(ai_fix), rules=RULES, made=200.0))
        lists.append(ListRow(1, sid, truth, checked=300.0, changed_at=300_000.0, saved=300.0))
    return score_all(songs, runs, lists)


def test_each_verdict():
    assert (MIN_SONGS, MIN_FIX_DIFF, MIN_WIN_SHARE) == (20, 1.0, pytest.approx(2 / 3))

    # 19 songs -> too early.
    early = _make_verdict_case([(0, 3)] * (MIN_SONGS - 1))
    assert early["verdict"] == f"{MIN_SONGS - 1} of {MIN_SONGS} songs checked and done by both models. Too early to tell."

    # 20 songs: SongFormer better by 1.0 fix on avg and wins 14 of 20 (>= 2/3).
    sf_wins = _make_verdict_case([(0, 2)] * 14 + [(2, 2)] * 2 + [(2, 0)] * 4)
    # Differing: 18 (sf wins 14, 14/18 > 2/3), avg diff: (2*14 - 2*4)/20 = 1.0.
    assert sf_wins["verdict"] == "SongFormer is better."

    # 20 songs: All-in-one better by 2.0 fixes on avg and wins 16 of 20.
    ai_wins = _make_verdict_case([(3, 0)] * 16 + [(0, 2)] * 4)
    assert ai_wins["verdict"] == "All-in-one is better."

    # 20 songs: avg diff >= 1.0 fix, but only wins 10 of 20 (< 2/3) -> too close.
    low_share = _make_verdict_case([(0, 4)] * 10 + [(1, 0)] * 10)
    assert low_share["verdict"] == "Too close to call."

    # 20 songs: wins every differing song (19 of 19), but avg diff = 19/20 = 0.95 < 1.0 -> too close.
    small_diff = _make_verdict_case([(0, 1)] * 19 + [(0, 0)])
    assert small_diff["verdict"] == "Too close to call."

    # 20 songs: all tied -> too close.
    all_tied = _make_verdict_case([(1, 1)] * 20)
    assert all_tied["verdict"] == "Too close to call."

    # Verdict uses only the newest version of each model.
    truth = make_list((0.0, "intro"), (20.0, "verse"))
    songs = [SongRow(f"s{i}", f"v{i}", DURATION, BEATS_120) for i in range(20)]
    runs = []
    lists = []
    for i in range(20):
        sid = f"s{i}"
        runs.append(RunRow(sid, "songformer", "sf-old", {}, shown=truth, rules=RULES, made=100.0))
        runs.append(RunRow(sid, "allinone", "ai-1", {}, shown=make_list((0.0, "intro"), (40.0, "outro")), rules=RULES, made=100.0))
        if i < 5:
            runs.append(RunRow(sid, "songformer", "sf-new", {}, shown=truth, rules=RULES, made=200.0))
        lists.append(ListRow(1, sid, truth, checked=300.0, changed_at=300_000.0, saved=300.0))
    newest_only = score_all(songs, runs, lists)
    assert newest_only["verdict"] == f"5 of {MIN_SONGS} songs checked and done by both models. Too early to tell."


def test_api_route_owner_only_and_no_names_or_titles_in_answer(nas):
    owner = nas.owner()
    max_id, _ = nas.person(owner, "Max Secret")
    ana_id, _ = nas.person(owner, "Ana Hidden")

    # Add a YouTube song with sensitive title/artist, plus a second song still waiting.
    s1 = nas.library.add_video("aqz-KE-bpKQ", "Private Song Title", "Hidden Artist Name")
    nas.library.update(s1["id"], status="ready", duration=DURATION, frames=int(DURATION * 44_100))
    s2 = nas.library.add_video("dQw4w9WgXcQ", "Waiting Song Title", "Other Artist")
    nas.library.update(s2["id"], status="ready", duration=DURATION, frames=int(DURATION * 44_100))

    sf_shown = make_list((0.0, "intro"), (20.0, "verse"), (40.0, "chorus"))
    ai_shown = make_list((0.0, "intro"), (20.0, "verse"), (44.0, "outro"))
    truth = make_list((0.0, "intro", "Max Private Label"), (20.0, "verse"), (40.0, "chorus"))

    with nas.database.use() as db:
        db.execute(
            "INSERT INTO section_songs (song_id, video, title, artist, duration, beats) VALUES (?, ?, ?, ?, ?, ?)",
            (s1["id"], "aqz-KE-bpKQ", "Private Song Title", "Hidden Artist Name", DURATION, json.dumps(BEATS_120)),
        )
        db.execute(
            "INSERT INTO section_runs (id, song_id, model, version, raw, shown, rules, made, seconds, device, peak_mib) "
            "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            ("r-sf", s1["id"], "songformer", "sf-1", "{}", json.dumps(sf_shown), RULES, 100.0, 2.0, "cuda", 2000),
        )
        db.execute(
            "INSERT INTO section_runs (id, song_id, model, version, raw, shown, rules, made, seconds, device, peak_mib) "
            "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            ("r-ai", s1["id"], "allinone", "ai-1", "{}", json.dumps(ai_shown), RULES, 110.0, 2.0, "cuda", 2000),
        )
        db.execute(
            "INSERT INTO section_runs (id, song_id, model, version, raw, shown, rules, made, seconds, device, peak_mib) "
            "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            ("r-dr", s1["id"], "drums", "1", '{"changes":[],"fills":[]}', None, None, 90.0, 1.0, "cpu", 0),
        )
        for pid in (max_id, ana_id):
            db.execute(
                "INSERT INTO section_lists (person_id, song_id, base, list, checked, changed_at, saved) "
                "VALUES (?, ?, ?, ?, ?, ?, ?)",
                (pid, s1["id"], "r-sf", json.dumps(truth), 200.0, 200_000.0, 200.0),
            )

    # Remove Ana and delete s1; both checked lists must still count and stay anonymous.
    assert owner.delete(f"/api/people/{ana_id}").status_code == 204
    assert owner.delete(f"/api/songs/{s1['id']}").status_code == 204

    # Access checks: stranger, worker key, non-owner session all refused.
    assert nas.browser().get("/api/sections").status_code == 401
    assert nas.browser().get("/api/sections", headers={"Authorization": f"Bearer {KEY}"}).status_code == 401
    max_person = Person(max_id, "Max Secret", False)
    non_owner_browser = nas.browser()
    non_owner_browser.cookies.set(
        "__Host-session", nas.people.open_session(max_person), domain="songs.example.me", path="/"
    )
    assert non_owner_browser.get("/api/sections").status_code == 401
    # Direct owner_only dependency check returns 403 for a non-owner person.
    with pytest.raises(HTTPException) as exc:
        owner_only(SimpleNamespace(state=SimpleNamespace(person=max_person)))
    assert exc.value.status_code == 403

    # Owner gets exact schema with numbers only.
    res = owner.get("/api/sections")
    assert res.status_code == 200
    body = res.json()
    assert set(body) == {"songs", "models", "verdict"}
    assert body["songs"] == {"checked": 1, "started": 0, "untouched": 0, "waiting": 1}
    assert len(body["models"]) == 2
    assert [m["model"] for m in body["models"]] == ["songformer", "allinone"]
    for m in body["models"]:
        assert set(m) == {"model", "version", "songs", "starts", "found", "missed", "extra", "named", "fixes"}
    assert body["verdict"] == f"1 of {MIN_SONGS} songs checked and done by both models. Too early to tell."

    serialized = json.dumps(body)
    for forbidden in (
        "Olive",
        "Max",
        "Ana",
        "Secret",
        "Hidden",
        "Private",
        "Waiting Song",
        "aqz-KE-bpKQ",
        "dQw4w9WgXcQ",
        s1["id"],
        s2["id"],
        "drums",
    ):
        assert forbidden not in serialized
