"""Reads YouTube links and turns what YouTube says about a video into a title and an artist."""

import json
import re
import urllib.request
from urllib.parse import parse_qs, quote, urlsplit

_ID = re.compile(r"[A-Za-z0-9_-]{11}", re.ASCII)
_IN_PATH = {"shorts", "embed", "live", "v"}
_LONGEST = 300
# What uploaders put in brackets that says nothing about the song. "Live" or "Acoustic" does, so those stay.
_NOISE = re.compile(
    r"(?:official|music|lyrics?|audio|video|visuali[sz]er|clip|mv|m/v|hd|hq|uhd|4k|8k|1080p|720p|60fps|full|with|and|in|&"
    r"|high|quality|explicit|clean|version|remaster(?:ed)?|upgrade|(?:19|20)\d\d|[\s,.|/+-])+",
    re.IGNORECASE,
)
_BRACKETS = re.compile(r"\(([^()]*)\)|\[([^\[\]]*)\]")
_TAIL = re.compile(r"\s*[-|]?\s*\bofficial\s+(?:music\s+|lyrics?\s+|audio\s+)?(?:video|audio)\s*$", re.IGNORECASE)
_DASH = re.compile(r"\s+[-\u2013\u2014]\s+")


def video_id(text: str) -> str | None:
    """The video a link points to. Only this id is ever used, never the address someone typed."""
    text = text.strip()
    if not re.match(r"https?://", text, re.IGNORECASE):
        text = f"https://{text}"
    try:
        parts = urlsplit(text)
        host = (parts.hostname or "").lower()
    except ValueError:
        return None
    path = [piece for piece in parts.path.split("/") if piece]
    found = ""
    if host == "youtu.be":
        found = path[0] if path else ""
    elif host == "youtube.com" or host.endswith(".youtube.com"):
        if path == ["watch"]:
            found = parse_qs(parts.query).get("v", [""])[0]
        elif len(path) >= 2 and path[0] in _IN_PATH:
            found = path[1]
    return found if _ID.fullmatch(found) else None


def _tidy(title: str) -> str:
    def without_noise(match: re.Match[str]) -> str:
        inside = match[1] if match[1] is not None else match[2]
        return " " if not inside.strip() or _NOISE.fullmatch(inside) else match[0]

    return " ".join(_TAIL.sub("", _BRACKETS.sub(without_noise, title)).split())


def song_name(title: str, channel: str = "", track: str = "", artist: str = "") -> tuple[str, str]:
    """(title, artist). The artist is empty when it would only be a guess."""
    title, channel, track, artist = (" ".join(text.split()) for text in (title, channel, track, artist))
    label = re.sub(r"\s+-\s+Topic$|VEVO$", "", channel)
    ours = label if label != channel else ""  # channels that YouTube or the label runs for the artist
    if channel.endswith(" - Topic") and track:
        # Only these videos are the recording itself; elsewhere "track" may be a song heard in the background.
        return track[:_LONGEST], (artist or ours)[:_LONGEST]
    tidy = _tidy(title) or title
    pieces = _DASH.split(tidy, maxsplit=1)
    if len(pieces) == 2 and all(pieces):
        return pieces[1][:_LONGEST], pieces[0][:_LONGEST]
    return (tidy or "YouTube video")[:_LONGEST], ours[:_LONGEST]


def look_up(video: str) -> tuple[str, str] | None:
    """The name to show until the PC gets to the song. None if YouTube doesn't answer quickly."""
    page = quote(f"https://www.youtube.com/watch?v={video}", safe="")
    address = f"https://www.youtube.com/oembed?format=json&url={page}"
    try:
        with urllib.request.urlopen(address, timeout=4) as answer:
            about = json.loads(answer.read(100_000))
        return song_name(str(about["title"]), str(about.get("author_name", "")))
    except (OSError, ValueError, KeyError, TypeError):
        return None
