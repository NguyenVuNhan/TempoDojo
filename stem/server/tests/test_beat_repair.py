import copy

from stemapp.beat_repair import fill_holes, find_holes, repair_beats


def steady(start, gap, count, first_down=0):
    return [{"t": round(start + i * gap, 2), "down": i % 4 == first_down} for i in range(count)]


def beats(times, downs=()):
    return [{"t": t, "down": t in downs} for t in times]


def gaps(found):
    return [b["t"] - a["t"] for a, b in zip(found, found[1:])]


# What the detector really found where the drums stop in "Welcome to the Black Parade".
BREAK_START = 102.68
BREAK_END = 107.04
BREAK = beats(
    [103.08, 103.28, 103.58, 103.66, 103.92, 104.24, 104.46, 104.78, 105.1,
     105.2, 105.44, 105.56, 105.72, 105.84, 106.06, 106.4, 106.72],
    {104.46, 105.72},
)
BEFORE = steady(BREAK_START - 40 * 0.401, 0.401, 40)
AFTER = steady(BREAK_END, 0.3125, 41)
SONG = BEFORE + [{"t": BREAK_START, "down": True}] + BREAK + AFTER


def test_a_steady_song_is_left_alone():
    song = steady(0.5, 0.4, 100)
    assert repair_beats(song) == song


def test_a_sudden_tempo_change_is_left_alone():
    song = steady(0, 0.8, 40) + steady(32.0, 0.4, 60) + steady(56.0, 0.31, 60)
    assert repair_beats(song) == song


def test_a_messy_break_becomes_even_at_the_new_tempo():
    fixed = repair_beats(SONG)
    inside = [b for b in fixed if BREAK_START <= b["t"] < BREAK_END]
    assert len(inside) == 14
    middle = [b for b in fixed if BREAK_START <= b["t"] <= BREAK_END]
    assert all(abs(gap - 4.36 / 14) < 0.002 for gap in gaps(middle))
    assert [i for i, b in enumerate(inside) if b["down"]] == [0, 2, 6, 10]


def test_beats_outside_the_break_stay_exactly_where_they_were():
    fixed = repair_beats(SONG)
    assert [b for b in fixed if b["t"] <= BREAK_START] == [b for b in SONG if b["t"] <= BREAK_START]
    assert [b for b in fixed if b["t"] >= BREAK_END] == AFTER


def test_one_stray_beat_is_removed():
    song = steady(0, 0.4, 60)
    messy = sorted(song + [{"t": 10.13, "down": False}], key=lambda b: b["t"])
    fixed = repair_beats(messy)
    assert len(fixed) == 60
    assert all(abs(gap - 0.4) < 0.02 for gap in gaps(fixed))


def test_one_missed_beat_is_filled_in():
    song = steady(0, 0.4, 60)
    fixed = repair_beats(song[:30] + song[31:])
    assert len(fixed) == 60
    assert all(abs(gap - 0.4) < 0.02 for gap in gaps(fixed))


def test_a_long_silence_is_not_filled():
    song = steady(0, 0.65, 30) + [{"t": 21.4, "down": False}] + steady(25.1, 0.67, 30)
    assert repair_beats(song) == song


def test_a_gradual_slow_down_is_left_alone():
    t, song = 0.0, []
    for i in range(80):
        song.append({"t": round(t, 2), "down": i % 4 == 0})
        t += 0.4 * 1.02 ** max(0, i - 40)
    assert repair_beats(song) == song


def test_repairing_twice_changes_nothing_more():
    once = repair_beats(SONG)
    assert repair_beats(once) == once


def test_short_songs_and_input_are_untouched():
    assert repair_beats([]) == []
    assert repair_beats(beats([1.0])) == beats([1.0])
    assert repair_beats(beats([1.0, 1.4, 1.5])) == beats([1.0, 1.4, 1.5])
    before = copy.deepcopy(SONG)
    repair_beats(SONG)
    assert SONG == before


# "Welcome to the Black Parade" from 4:45: the first reading, then one that heard it better.
QUIET = (
    [{"t": round(288.72 - i * 0.65, 2), "down": i % 4 == 1} for i in range(20, 0, -1)]
    + beats([288.72, 291.26, 294.96], {291.26})
    + [{"t": round(295.66 + i * 0.68, 2), "down": i % 4 == 1} for i in range(20)]
)
BETTER = beats([288.72, 289.36, 289.98, 290.62, 291.26, 292.94, 293.62, 294.3, 294.98], {290.62, 293.62})


def test_a_hole_is_filled_from_the_better_reading_and_nothing_else_changes():
    filled = fill_holes(QUIET, [{"t": 280.0, "down": False}] + BETTER + [{"t": 297.5, "down": True}])
    middle = [b for b in filled if 288.72 <= b["t"] <= 294.97]
    assert [b["t"] for b in middle] == [288.72, 289.36, 289.98, 290.62, 291.26, 292.94, 293.62, 294.3, 294.96]
    assert [b["t"] for b in middle if b["down"]] == [290.62, 293.62]
    assert [b for b in filled if b not in middle] == [b for b in QUIET if not 288.72 <= b["t"] <= 294.97]


def test_a_reading_that_is_no_better_does_not_replace_anything():
    assert fill_holes(QUIET, []) == QUIET
    assert fill_holes(QUIET, beats([290.0])) == QUIET


def test_holes_are_found_only_where_beats_go_missing():
    assert len(find_holes(QUIET)) == 1
    assert find_holes(SONG) == []
    assert find_holes(steady(0, 0.4, 60) + steady(24, 0.8, 60)) == []
    assert find_holes(steady(0, 0.8, 41) + steady(32.4, 0.4, 60)) == []
    assert find_holes(beats([1.0, 9.0])) == []


def test_a_short_pause_is_counted_back_from_where_the_beat_returns():
    fixed = [b["t"] for b in repair_beats(fill_holes(QUIET, BETTER)) if 290.6 < b["t"] < 293.7]
    assert fixed == [290.62, 291.26, 292.26, 292.94, 293.62]


def test_two_bar_starts_in_a_row_keep_the_one_in_step_with_the_bars_around_it():
    song = steady(0, 0.5, 60)
    for extra in (19, 41):  # one just before a true bar start, one just after
        messy = [{**b, "down": b["down"] or i == extra} for i, b in enumerate(song)]
        assert repair_beats(messy) == song


# What the detector really found in "Viva La Vida" from 3:40, where it counts at double speed now and then.
DOUBLED = (
    steady(220.34 - 24 * 0.44, 0.44, 24, 3)
    + beats(
        [220.34, 220.58, 220.76, 221.02, 221.22, 221.44, 221.64, 222.06, 222.46, 222.92, 223.36, 223.8,
         224.26, 224.48, 224.7, 224.96, 225.12, 225.42, 225.84, 226.38, 226.64, 226.84, 227.1, 227.3, 227.5,
         227.9, 228.38, 228.88, 229.34, 229.82, 230.32, 230.8, 231.2, 231.62, 232.06, 232.48, 232.92, 233.38,
         233.8],
        {221.44, 221.64, 223.36, 224.96, 225.12, 226.64, 226.84, 228.38, 230.32, 232.06, 233.8},
    )
)


def test_a_few_beats_at_double_speed_do_not_set_the_tempo():
    fixed = repair_beats(DOUBLED)
    assert all(0.38 < gap < 0.52 for gap in gaps(fixed))
    downs = [i for i, b in enumerate(fixed) if b["down"]]
    assert {b - a for a, b in zip(downs, downs[1:])} == {4}


# What the detector really found where "C.h.a.o.s.m.y.t.h." falls apart at the end, from 4:57.
FALLING_APART = steady(297.68 - 24 * 0.64, 0.64, 24) + beats(
    [297.68, 298.32, 298.46, 299.1, 299.32, 299.42, 299.74, 300.06, 300.24, 300.38, 300.5, 300.88, 301.02,
     301.2, 301.36, 301.68, 302.16, 302.32, 302.48, 302.82, 303.14, 303.46, 303.6, 303.76, 304.12, 304.42,
     304.6, 304.74, 305.1, 305.4, 305.56, 306.04, 306.52, 308.12, 309.12, 310.84],
    {297.68, 299.1, 300.24, 300.38, 300.5, 301.68, 302.82, 303.14, 304.12, 304.42, 305.56, 306.52, 308.12},
)


def test_the_last_clear_beats_are_repaired_before_a_song_falls_apart():
    fixed = [b["t"] for b in repair_beats(FALLING_APART) if 297.6 < b["t"] < 300.9]
    assert fixed == [297.68, 298.32, 298.96, 299.6, 300.24, 300.88]
