"""Turns a model's raw section segments into the clean list shown in the app."""

import math
from typing import Any, TypedDict

RULES = 1
MIN_BARS = 4
MIN_SECONDS = 8.0
# As many as the app may send back.
MAX_PARTS = 60
MAX_NAME_BYTES = 80
KINDS = frozenset({"intro", "verse", "prechorus", "chorus", "bridge", "solo", "inst", "break", "outro", "other"})
_ALIASES = {"pre-chorus": "prechorus"}
_JOIN_LABELS = frozenset({"silence", "start", "end"})


class _FoundSectionRequired(TypedDict):
    id: str
    start: float
    kind: str


class FoundSection(_FoundSectionRequired, total=False):
    name: str


def _trim_bytes(text: str, limit: int) -> str:
    encoded = text.encode("utf-8")
    if len(encoded) <= limit:
        return text
    return encoded[:limit].decode("utf-8", errors="ignore").strip()


def _normalize_label(label: str) -> tuple[str, str | None]:
    cleaned = label.strip()
    lowered = cleaned.lower()
    if lowered in _ALIASES:
        return _ALIASES[lowered], None
    if lowered in KINDS:
        return lowered, None
    name = _trim_bytes(cleaned, MAX_NAME_BYTES)
    return "other", name or None


def _merge_fillers(segments: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Joins silence, start and end into their neighbour while keeping other boundaries intact."""
    merged: list[dict[str, Any]] = []
    leading_start: float | None = None
    for row in segments:
        start, end, label = float(row["start"]), float(row["end"]), str(row["label"])
        if label.strip().lower() in _JOIN_LABELS:
            if merged:
                merged[-1]["end"] = max(merged[-1]["end"], end)
            elif leading_start is None:
                leading_start = start
        else:
            merged.append(
                {
                    "start": leading_start if leading_start is not None else start,
                    "end": end,
                    "label": label,
                }
            )
            leading_start = None
    return merged


def _merge_short(parts: list[dict[str, Any]], minimum: float) -> None:
    while len(parts) > MAX_PARTS or (len(parts) > 1 and min(part["span"] for part in parts) < minimum):
        idx = min(range(len(parts)), key=lambda k: parts[k]["span"])
        short = parts.pop(idx)
        # Prefer a like-labelled following neighbour, otherwise extend the preceding section.
        same_next = idx < len(parts) and (parts[idx]["kind"], parts[idx]["name"]) == (short["kind"], short["name"])
        target = idx if idx == 0 or same_next else idx - 1
        parts[target]["span"] += short["span"]
        parts[target]["at"] = min(parts[target]["at"], short["at"])


def _format_parts(parts: list[dict[str, Any]], bar_starts: list[float] | None) -> list[FoundSection]:
    result: list[FoundSection] = []
    for idx, part in enumerate(parts):
        start = 0.0 if idx == 0 else (bar_starts[part["at"]] if bar_starts is not None else float(part["at"]))
        section: FoundSection = {"id": f"s{idx + 1}", "start": start, "kind": part["kind"]}
        if part["name"] is not None:
            section["name"] = part["name"]
        result.append(section)
    return result


def shown(
    raw: dict[str, Any] | list[dict[str, Any]], beats: list[dict[str, Any]], duration: float
) -> list[FoundSection]:
    segments = raw.get("segments", []) if isinstance(raw, dict) else raw
    cleaned = _merge_fillers(segments)
    if not cleaned:
        return []

    bar_starts = sorted(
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

    if bar_starts:
        snapped: list[dict[str, Any]] = []
        for idx, row in enumerate(cleaned):
            bar = min(range(len(bar_starts)), key=lambda k: abs(bar_starts[k] - row["start"])) if idx else 0
            kind, name = _normalize_label(row["label"])
            snapped.append({"bar": bar, "kind": kind, "name": name})
        parts = [
            {"at": row["bar"], "span": stop - row["bar"], "kind": row["kind"], "name": row["name"]}
            for idx, row in enumerate(snapped)
            for stop in (snapped[idx + 1]["bar"] if idx + 1 < len(snapped) else len(bar_starts),)
            if stop > row["bar"]
        ]
        _merge_short(parts, MIN_BARS)
        return _format_parts(parts, bar_starts)

    parts = []
    for idx, row in enumerate(cleaned):
        start = 0.0 if idx == 0 else max(0.0, row["start"])
        stop = max(0.0, cleaned[idx + 1]["start"]) if idx + 1 < len(cleaned) else float(duration)
        if stop > start:
            kind, name = _normalize_label(row["label"])
            parts.append({"at": start, "span": stop - start, "kind": kind, "name": name})
    _merge_short(parts, MIN_SECONDS)
    return _format_parts(parts, None)
