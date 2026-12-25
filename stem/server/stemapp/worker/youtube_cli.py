"""Downloads one YouTube video.

Usage: python -m stemapp.worker.youtube_cli <video_id> <folder> <tools> [cookies.txt] [--sound-only]

Runs as its own process because the downloader is replaced by newer versions while the worker keeps running.
Writes about.json: either what was downloaded, or why it couldn't be.
"""

import json
import os
import re
import sys
from pathlib import Path

LONGEST_SECONDS = 3 * 3600
# H.264 plays on every phone. A long video gets a smaller picture, because the NAS takes at most 300 MB.
_PICTURE = "bestvideo[vcodec^=avc1][height<=720][filesize<?270M]"
# Stereo sound that every ffmpeg can read comes first; the "best" may be a new surround format.
_FORMATS = "/".join(
    (
        f"{_PICTURE}+bestaudio[acodec=opus]",
        f"{_PICTURE}+bestaudio[acodec^=mp4a.40]",
        f"{_PICTURE}+bestaudio",
        "best[ext=mp4][height<=720]",
        "best[height<=720]",
        "best",
    )
)
_SOUND = "bestaudio[acodec=opus]/bestaudio[acodec^=mp4a.40]/bestaudio/best"
# In this order: the first that matches YouTube's message decides.
_REASONS = (
    ("yt_private", r"private video"),
    ("yt_paid", r"members[- ]only|join this channel|premium|requires payment|purchase|rent"),
    ("yt_age", r"confirm your age|age[- ]restricted|inappropriate for some users"),
    ("yt_busy", r"not a bot|too many requests|429|rate[- ]limit"),
    ("yt_region", r"in your country|from your location|geo[- ]?restrict"),
    ("yt_live", r"live event will begin|premieres in|is offline|live stream recording is not available"),
    ("yt_gone", r"video (?:is )?unavailable|has been removed|no longer available|account .*terminated|does ?n.t exist"),
    ("disk", r"no space left|not enough space|disk full"),
    ("yt_network", r"getaddrinfo|name resolution|timed out|connection|network is unreachable|unreachable host|ssl"),
)


def reason_for(message: str) -> str:
    for reason, pattern in _REASONS:
        if re.search(pattern, message, re.IGNORECASE):
            return reason
    return "yt_broken"


def _show_progress(status: dict, picture: bool) -> None:
    """The picture is by far the larger of the two files."""
    total = status.get("total_bytes") or status.get("total_bytes_estimate")
    if status.get("status") != "downloading" or not total:
        return
    done = (status.get("downloaded_bytes") or 0) / total
    if not picture:
        print(f"{int(98 * done)}%|", file=sys.stderr, flush=True)
        return
    sound = (status.get("info_dict") or {}).get("vcodec") == "none"
    print(f"{int(90 + 8 * done if sound else 90 * done)}%|", file=sys.stderr, flush=True)


def download(
    video: str, folder: Path, tools: Path, cookies: Path | None = None, picture: bool = True
) -> dict[str, str]:
    import imageio_ffmpeg
    from yt_dlp import YoutubeDL
    from yt_dlp.utils import DownloadError

    deno = tools / "bin" / ("deno.exe" if os.name == "nt" else "deno")
    options = {
        "format": _FORMATS if picture else _SOUND,
        "merge_output_format": "mp4",
        "ffmpeg_location": imageio_ffmpeg.get_ffmpeg_exe(),
        "progress_hooks": [lambda status: _show_progress(status, picture)],
        "outtmpl": str(folder / "source.%(ext)s"),
        "noplaylist": True,
        "noprogress": True,
        "quiet": True,
        "fixup": "never",  # the next step reads the file whatever its shape
        "cachedir": False,
        "js_runtimes": {"deno": {"path": str(deno)}},
    }
    if cookies:
        options["cookiefile"] = str(cookies)
    try:
        with YoutubeDL(options) as youtube:
            info = youtube.extract_info(f"https://www.youtube.com/watch?v={video}", download=False)
            if info.get("live_status") in ("is_live", "is_upcoming", "post_live"):
                return {"failed": "yt_live"}
            if (info.get("duration") or 0) > LONGEST_SECONDS:
                return {"failed": "long"}
            youtube.process_ie_result(info, download=True)
    except DownloadError as error:
        print(error, file=sys.stderr)
        return {"failed": reason_for(str(error))}
    file = next((path for path in folder.glob("source.*") if path.suffix != ".part"), None)
    if file is None:
        return {"failed": "yt_broken"}
    about = {name: str(info.get(name) or "")[:1000] for name in ("title", "channel", "track", "artist")}
    return {"file": file.name, **about}


def main() -> None:
    # Ids of videos can start with a dash, so only the end is looked at.
    picture = sys.argv[-1] != "--sound-only"
    video, folder, tools, *cookies = sys.argv[1:] if picture else sys.argv[1:-1]
    folder = Path(folder)
    about = download(video, folder, Path(tools), Path(cookies[0]) if cookies else None, picture)
    (folder / "about.json").write_text(json.dumps(about), encoding="utf-8")


if __name__ == "__main__":
    main()
