"""Evens out short stretches where the beat detector lost its place."""

import math
from collections import Counter
from statistics import median

# This many gaps in a row, the longest at most this many times the shortest, count as steady.
STEADY_RUN = 4
STEADY_SPREAD = 1.3
# Gaps looked at on each side of a stretch to find the tempo there.
NEIGHBOURS = 8
# How far the repaired spacing may be from the tempo on either side.
TEMPO_TOLERANCE = 0.06
# How many beats further out a repair may start or end. Beats at double speed throw off more of those around them.
REACH = 3
DOUBLED_REACH = 7
# The detected beats must support the repair at least this much (0 to 1).
MIN_SCORE = 0.4
CLOSE_SECONDS = 0.04
# A gap this many times longer than those on both sides means beats went missing.
HOLE = 1.6
# Beats this much closer than usual are crowded.
CROWDED = 0.8
# Pauses longer than this many beats are left silent.
LONGEST_PAUSE = 3


def repair_beats(beats: list[dict]) -> list[dict]:
    """Returns a new list. Stretches with no clear answer are left as they were."""
    if len(beats) < 2 * NEIGHBOURS:
        return [dict(beat) for beat in beats]
    beats = _fill_pauses(beats)
    times = [beat["t"] for beat in beats]
    gaps = [b - a for a, b in zip(times, times[1:])]
    bar = _beats_per_bar(beats)
    fixed: list[dict] = []
    done = 0
    for first, last, doubled in _join_doubled(gaps, _uneven_stretches(gaps)):
        repair = _repair(beats, times, gaps, first, last, doubled)
        if repair is None or repair[0] < done:
            continue
        start, end, count = repair
        fixed += [dict(beat) for beat in beats[done:start]]
        fixed += _grid(beats, start, end, count, bar)
        done = end
    return _single_bar_starts(fixed + [dict(beat) for beat in beats[done:]], bar)


def _missing(gaps: list[float]) -> list[int]:
    """Numbers of the gaps where beats went missing."""
    found = []
    for i in range(1, len(gaps) - 1):
        sides = gaps[max(0, i - NEIGHBOURS) : i], gaps[i + 1 : i + 1 + NEIGHBOURS]
        if min(map(len, sides)) >= STEADY_RUN and gaps[i] > HOLE * max(map(median, sides)):
            found.append(i)
    return found


def _fill_pauses(beats: list[dict]) -> list[dict]:
    """Counts back from where the beat returns, so the clicks are in time with the music after the pause."""
    times = [beat["t"] for beat in beats]
    gaps = [b - a for a, b in zip(times, times[1:])]
    added = []
    for i in _missing(gaps):
        step = median(gaps[i + 1 : i + 1 + NEIGHBOURS])
        count = round(gaps[i] / step)
        if count <= LONGEST_PAUSE:
            added += [{"t": round(times[i + 1] - k * step, 3), "down": False} for k in range(1, count)]
    return sorted(beats + added, key=lambda beat: beat["t"])


def find_holes(beats: list[dict]) -> list[tuple[int, int]]:
    """Beat numbers on either side of each stretch where beats went missing."""
    times = [beat["t"] for beat in beats]
    holes: list[tuple[int, int]] = []
    for i in _missing([b - a for a, b in zip(times, times[1:])]):
        # A lone beat or two between gaps is part of the same hole.
        if holes and i - holes[-1][1] < STEADY_RUN:
            holes[-1] = (holes[-1][0], i + 1)
        else:
            holes.append((i, i + 1))
    return holes


def fill_holes(beats: list[dict], better: list[dict]) -> list[dict]:
    """Uses `better` inside the holes of `beats`, and changes nothing else."""
    filled: list[dict] = []
    done = 0
    for start, end in find_holes(beats):
        a, b = beats[start]["t"], beats[end]["t"]
        inside = [beat for beat in better if a < beat["t"] < b]
        gaps = [y["t"] - x["t"] for x, y in zip(inside, inside[1:])]
        edge = median(gaps) / 2 if gaps else 0.0
        inside = [beat for beat in inside if a + edge < beat["t"] < b - edge]
        if len(inside) <= end - start - 1:
            continue
        filled += beats[done : start + 1] + inside
        done = end
    return [dict(beat) for beat in filled + beats[done:]]


def _single_bar_starts(beats: list[dict], bar: int) -> list[dict]:
    """No bar is one beat long, so of two bar starts in a row keep the one in step with the bars around it."""

    def in_step(i: int) -> int:
        near = (i + k * bar for k in (-3, -2, -1, 1, 2, 3))
        return sum(beats[j]["down"] for j in near if 0 <= j < len(beats))

    kept = [dict(beat) for beat in beats]
    for i in range(len(beats) - 1):
        if kept[i]["down"] and kept[i + 1]["down"]:
            kept[i if in_step(i) < in_step(i + 1) else i + 1]["down"] = False
    return kept


def _uneven_stretches(gaps: list[float]) -> list[tuple[int, int]]:
    """First and last gap number of each stretch between steady runs."""
    steady = [False] * len(gaps)
    for i in range(len(gaps) - STEADY_RUN + 1):
        run = gaps[i : i + STEADY_RUN]
        if max(run) <= STEADY_SPREAD * min(run):
            steady[i : i + STEADY_RUN] = [True] * STEADY_RUN
    stretches: list[tuple[int, int]] = []
    for i, is_steady in enumerate(steady):
        if is_steady:
            continue
        if stretches and stretches[-1][1] == i - 1:
            stretches[-1] = (stretches[-1][0], i)
        else:
            stretches.append((i, i))
    return stretches


def _join_doubled(gaps: list[float], stretches: list[tuple[int, int]]) -> list[tuple[int, int, bool]]:
    """
    Joins stretches with only a few crowded beats between them, and marks them. Those beats are the
    detector counting at double speed for a moment, and would give the stretches beside them the wrong tempo.
    """
    joined: list[tuple[int, int, bool]] = []
    for first, last in stretches:
        if joined:
            start, end, _ = joined[-1]
            between = gaps[end + 1 : first]
            around = gaps[max(0, start - NEIGHBOURS) : start], gaps[last + 1 : last + 1 + NEIGHBOURS]
            if len(between) < NEIGHBOURS and all(around) and median(between) < CROWDED * min(map(median, around)):
                joined[-1] = (start, last, True)
                continue
        joined.append((first, last, False))
    return joined


def _repair(
    beats: list[dict], times: list[float], gaps: list[float], first: int, last: int, doubled: bool
) -> tuple[int, int, int] | None:
    """The beats to repair between, and how many even beats belong there."""
    around = gaps[max(0, first - NEIGHBOURS) : first], gaps[last + 1 : last + 1 + NEIGHBOURS]
    # Without crowded beats it is a real pause or change of tempo.
    if not all(around) or min(gaps[first : last + 1]) > CROWDED * min(map(median, around)):
        return None
    best = None
    reach = DOUBLED_REACH if doubled else REACH
    # A stray beat often drags its neighbours along, so also try starting or ending a little further out.
    for before in range(reach + 1):
        for after in range(reach + 1):
            start, end = first - before, last + 1 + after
            if start < 1 or end > len(gaps) - 1:
                continue
            span = times[end] - times[start]
            for normal in (median(gaps[max(0, start - NEIGHBOURS) : start]), median(gaps[end : end + NEIGHBOURS])):
                count = max(1, round(span / normal))
                if abs(span / count / normal - 1) > TEMPO_TOLERANCE:
                    continue
                score = _score(times[start : end + 1], count)
                if score < MIN_SCORE:
                    continue
                # Bar starts are the detector's surest beats, so begin and end on them if possible.
                bar_starts = beats[start]["down"] + beats[end]["down"]
                rank = (bar_starts, score - 0.02 * (before + after))
                if best is None or rank > best[0]:
                    best = (rank, start, end, count)
    return best and best[1:]


def _score(times: list[float], count: int) -> float:
    """How well `count` even beats match the ones detected."""
    inside = times[1:-1]
    if count < 2 or not inside:
        return 0.0
    step = (times[-1] - times[0]) / count
    total = 0.0
    for k in range(1, count):
        distance = min(abs(times[0] + k * step - t) for t in inside)
        total += math.exp(-0.5 * (distance / CLOSE_SECONDS) ** 2)
    return total / (count - 1)


def _beats_per_bar(beats: list[dict]) -> int:
    downs = [i for i, beat in enumerate(beats) if beat["down"]]
    lengths = Counter(b - a for a, b in zip(downs, downs[1:]))
    return min(lengths, key=lambda n: (-lengths[n], n)) if lengths else 4


def _grid(beats: list[dict], start: int, end: int, count: int, bar: int) -> list[dict]:
    """Even beats from `start` up to `end`, with bars counted back from the next bar start."""
    a, b = beats[start]["t"], beats[end]["t"]
    to_down = next((i - end for i in range(end, len(beats)) if beats[i]["down"]), None)
    return [
        {
            "t": round(a + k * (b - a) / count, 3),
            "down": (k == 0 and beats[start]["down"])
            or (to_down is not None and (count - k + to_down) % bar == 0),
        }
        for k in range(count)
    ]
