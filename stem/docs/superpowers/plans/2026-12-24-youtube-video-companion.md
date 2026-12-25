# YouTube Video Companion Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let users paste a YouTube music video URL in Practice Player to download and split it locally on their PC, then play the video muted and locked in sync with the stem engine on iPhone, iPad, and PC.

**Architecture:** The FastAPI backend adds a `yt-dlp`-backed download stage (`youtube.py`) ahead of the existing single-song worker's decode/split/beats pipeline, storing an iOS-compatible 720p H.264 `video.mp4` alongside the stems and serving it via HTTP Range responses. The React frontend adds YouTube URL submission to the Library, a `useVideoSync` hook locking a muted `<video playsInline>` element to the Web Audio stem engine clock, and a shared in-app fullscreen `VideoOverlay` triggered by a button on `PlayerPhone` and by a compact hover/touch-zoomable preview in `PlayerPc`.

**Tech Stack:** Python 3.12, FastAPI, Starlette `FileResponse` (HTTP Range), `yt-dlp`, `imageio-ffmpeg`, `pytest`, React 19, TypeScript, Vite, `vitest`, Playwright.

**Spec:** [docs/superpowers/specs/2026-12-24-youtube-video-companion-design.md](../specs/2026-12-24-youtube-video-companion-design.md)

## Global Constraints

- Existing stack only: Windows PC running Python 3.12 + FastAPI + `uv`, React 19 + TypeScript + Vite frontend, accessed from iPhone/iPad Safari and Chrome over Tailscale HTTPS (`*.ts.net`).
- Existing host/origin security guard in `server/stemapp/api.py` and single-song worker concurrency model in `server/stemapp/jobs.py` remain intact.
- Existing viewport routing in `web/src/App.tsx` stays unchanged (iPad continues to use `PlayerPc`).
- Uploaded audio-only songs (`hasVideo: false`) look and behave identically to today, with no video UI shown.
- Video always plays `muted` with `playsInline`; the Web Audio stem engine is always the sole audio source and master clock.
- Fullscreen uses an in-app fixed overlay (`position: fixed; inset: 0`), never iOS native `<video>` fullscreen, with touch targets at least 44×44 px and screen wake lock active while playing.
- Automated tests (`uv run pytest`, `npm --prefix web test`, `npm --prefix web run e2e`) must never hit real YouTube—use injected stand-ins matching how splitting and beat detection are tested.

## Review Focus

1. **Watch URL with extra playlist/timestamp query params vs playlist-only URL** (`https://www.youtube.com/watch?v=dQw4w9WgXcQ&list=RD123&t=30s` vs `https://www.youtube.com/playlist?list=PL123`): single-video watch URLs must be accepted and normalized to the single video (ignoring `&list=`), while playlist-only URLs must be rejected with a plain error. (Pinned in Task 1.)
2. **Legacy `song.json` without `hasVideo` field**: pre-existing songs on disk must load with `hasVideo: False` and render zero video controls on both `PlayerPhone` and `PlayerPc`. (Pinned in Task 2 and Task 6.)
3. **Retry after download succeeded vs mid-download server restart**: retrying a YouTube song whose `source.*` and `video.mp4` already exist must skip re-downloading and go straight to splitting; restarting the server with a song stuck in `downloading` must requeue it to `waiting`. (Pinned in Task 2.)
4. **Cancelling a song mid-download**: `worker.cancel(song_id)` during download must abort via `stop_event` without marking the song `failed` and must remove `.work-*` temp files. (Pinned in Task 2.)
5. **Seek, loop wrap, and drift correction while video is not ready or buffering**: `useVideoSync` must not throw when `readyState < 1`, must snap on `wrapped` and large drift (>150 ms) when ready, and must never pause or stall the stem engine. (Pinned in Task 5.)

---

### Task 1: YouTube URL validation, title parsing, and `yt-dlp` downloader

**Files:**
- Modify: `pyproject.toml`
- Create: `server/stemapp/youtube.py`
- Create: `server/tests/test_youtube.py`

**Interfaces:**
- Consumes: `imageio_ffmpeg.get_ffmpeg_exe()`, `yt_dlp.YoutubeDL`
- Produces:
  - `class InvalidYouTubeUrl(ValueError)`
  - `class YouTubeDownloadError(RuntimeError)`
  - `class DownloadCancelled(Exception)`
  - `@dataclass(frozen=True) class DownloadResult: title: str; artist: str; audio_path: Path; video_path: Path`
  - `validate_youtube_url(raw: str) -> str` (returns canonical `https://www.youtube.com/watch?v=<11-char-id>`)
  - `parse_video_title(raw_title: str, uploader: str) -> tuple[str, str]`
  - `download_youtube(url: str, out_dir: Path, on_progress: Callable[[int], None], stop_event: threading.Event) -> DownloadResult`

- [ ] **Step 1: Add `yt-dlp` dependency to `pyproject.toml`**

Add `"yt-dlp"` to `[project].dependencies` in `pyproject.toml` and run `uv lock` (or `uv sync`) so the environment can import `yt_dlp`.

- [ ] **Step 2: Write the failing unit tests in `server/tests/test_youtube.py`**

```python
import threading
from pathlib import Path
import pytest
from stemapp.youtube import (
    DownloadCancelled,
    InvalidYouTubeUrl,
    YouTubeDownloadError,
    download_youtube,
    parse_video_title,
    validate_youtube_url,
)

@pytest.mark.parametrize(
    "raw,expected",
    [
        ("https://www.youtube.com/watch?v=dQw4w9WgXcQ", "https://www.youtube.com/watch?v=dQw4w9WgXcQ"),
        ("  https://youtu.be/dQw4w9WgXcQ?t=42  ", "https://www.youtube.com/watch?v=dQw4w9WgXcQ"),
        ("https://www.youtube.com/watch?v=dQw4w9WgXcQ&list=RD123&t=30s", "https://www.youtube.com/watch?v=dQw4w9WgXcQ"),
        ("https://m.youtube.com/watch?v=dQw4w9WgXcQ", "https://www.youtube.com/watch?v=dQw4w9WgXcQ"),
        ("https://music.youtube.com/watch?v=dQw4w9WgXcQ", "https://www.youtube.com/watch?v=dQw4w9WgXcQ"),
        ("https://www.youtube.com/shorts/dQw4w9WgXcQ", "https://www.youtube.com/watch?v=dQw4w9WgXcQ"),
    ],
)
def test_validate_youtube_url_accepts_single_videos(raw: str, expected: str) -> None:
    assert validate_youtube_url(raw) == expected

@pytest.mark.parametrize(
    "raw",
    [
        "",
        "not a url",
        "https://vimeo.com/123456",
        "https://www.youtube.com/playlist?list=PL123456",
        "https://www.youtube.com/@somechannel",
        "https://www.youtube.com/watch?v=short",
        "javascript:alert(1)",
    ],
)
def test_validate_youtube_url_rejects_invalid_and_playlists(raw: str) -> None:
    with pytest.raises(InvalidYouTubeUrl):
        validate_youtube_url(raw)

def test_parse_video_title_splits_artist_and_title() -> None:
    assert parse_video_title("My Chemical Romance - Welcome to the Black Parade", "MCR") == (
        "Welcome to the Black Parade",
        "My Chemical Romance",
    )
    assert parse_video_title("Drum Jam", "Drummer Channel") == ("Drum Jam", "Drummer Channel")
    assert parse_video_title("", "") == ("Untitled", "")

def test_download_youtube_cancels_when_stop_event_set(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    stop = threading.Event()
    stop.set()
    with pytest.raises(DownloadCancelled):
        download_youtube("https://www.youtube.com/watch?v=dQw4w9WgXcQ", tmp_path, lambda _: None, stop)
```

Also add a test mocking `yt_dlp.YoutubeDL` and `subprocess.run` (for ffmpeg remux/extract) to verify:
- `download_youtube` invokes `YoutubeDL` with `noplaylist=True`, `ffmpeg_location=get_ffmpeg_exe()`, and a format cap `height<=720`, reports monotonic 0–100 progress, writes `video.mp4` and `source.*`, and returns `DownloadResult`.
- `yt_dlp.utils.DownloadError` is wrapped as `YouTubeDownloadError`.

- [ ] **Step 3: Run tests to verify they fail**

Run: `uv run pytest server/tests/test_youtube.py -v`
Expected: FAIL with `ModuleNotFoundError: No module named 'stemapp.youtube'`

- [ ] **Step 4: Implement `server/stemapp/youtube.py`**

- `validate_youtube_url(raw: str) -> str`: parse with `urllib.parse.urlsplit`, require `http`/`https`, allow hosts `youtube.com`, `www.youtube.com`, `m.youtube.com`, `music.youtube.com`, `youtu.be`. Extract 11-char `[A-Za-z0-9_-]{11}` video ID from `v` query param (`/watch`), path segment (`youtu.be/<id>` or `/shorts/<id>`). Reject anything else with `InvalidYouTubeUrl("Enter a single YouTube video link.")`.
- `parse_video_title(raw_title: str, uploader: str) -> tuple[str, str]`: split on first `" - "` when both sides are non-empty; otherwise return `(raw_title.strip() or "Untitled", uploader.strip())`.
- `download_youtube(...) -> DownloadResult`: check `stop_event` before starting and inside `yt-dlp`'s `progress_hooks` (raising `DownloadCancelled`). Use `yt_dlp.YoutubeDL` with `noplaylist=True`, `quiet=True`, `no_warnings=True`, `ffmpeg_location=imageio_ffmpeg.get_ffmpeg_exe()`, format selecting best H.264 MP4 ≤720p + best m4a audio (`bestvideo[vcodec^=avc1][height<=720]+bestaudio[ext=m4a]/best[ext=mp4][height<=720]/best[height<=720]`), `merge_output_format="mp4"`, and `postprocessor_args={"merger": ["-movflags", "+faststart"]}` (if the downloaded video codec is not H.264, transcode to `libx264` + `yuv420p` + `+faststart` with ffmpeg so iOS Safari always plays it). Extract the audio track to `out_dir / "source.m4a"` (or `source.wav` via ffmpeg) and ensure `out_dir / "video.mp4"` exists. Wrap `yt_dlp.utils.DownloadError` in `YouTubeDownloadError`.

- [ ] **Step 5: Run tests to verify they pass**

Run: `uv run pytest server/tests/test_youtube.py -v`
Expected: PASS

- [ ] **Step 6: Commit**

```powershell
git add pyproject.toml uv.lock server/stemapp/youtube.py server/tests/test_youtube.py
git commit -m "feat: add YouTube URL validation and yt-dlp downloader"
```

---

### Task 2: Library YouTube entries and Worker download stage

**Files:**
- Modify: `server/stemapp/library.py`
- Modify: `server/stemapp/jobs.py`
- Modify: `server/tests/test_library.py`
- Modify: `server/tests/test_jobs.py`

**Interfaces:**
- Consumes: `DownloadCancelled`, `DownloadResult`, `YouTubeDownloadError`, `download_youtube` from `stemapp.youtube`
- Produces:
  - `Library.add_youtube(self, url: str) -> dict[str, Any]`
  - `song.json` fields: `hasVideo: bool` (default `False` for legacy/uploaded songs), `sourceUrl: str | None` (optional, present on YouTube songs)
  - `RunDownloadFn = Callable[[str, Path, Callable[[int], None], threading.Event], DownloadResult]`
  - `Worker(..., run_download: RunDownloadFn | None = None)`
  - Song status values: `"waiting" | "downloading" | "splitting" | "ready" | "failed"`
  - `ERR_DOWNLOAD = "Couldn't download this YouTube video. Check the link and try again."`

- [ ] **Step 1: Write failing tests in `server/tests/test_library.py` and `server/tests/test_jobs.py`**

In `server/tests/test_library.py`:
- `test_add_youtube_creates_waiting_song_with_video_flags`: `song = lib.add_youtube("https://www.youtube.com/watch?v=dQw4w9WgXcQ")` has `status == "waiting"`, `hasVideo is True`, `sourceUrl == url`, and `state.json` exists.
- `test_legacy_song_without_has_video_defaults_false`: write a `song.json` without `"hasVideo"`, verify `lib.get(id)["hasVideo"] is False` and `lib.list()[0]["hasVideo"] is False`.
- `test_requeue_unfinished_includes_downloading`: a song with `status == "downloading"` is reset to `status == "waiting"`, `progress == 0`, `error is None` and returned by `requeue_unfinished()`.

In `server/tests/test_jobs.py`:
- `test_worker_downloads_youtube_then_splits`: inject `run_download` that writes `work_dir / "source.wav"` and `work_dir / "video.mp4"` and returns `DownloadResult(title="Song", artist="Band", ...)`. Verify song transitions `downloading` → `splitting` → `ready`, `song_dir / "video.mp4"` and `song_dir / "source.wav"` exist, and `title`/`artist` are updated.
- `test_worker_retry_skips_download_when_files_exist`: song with `sourceUrl`, existing `source.wav` and `video.mp4`, fails during split, then retries—verify `run_download` is NOT called a second time.
- `test_worker_download_failure_sets_err_download`: `run_download` raises `YouTubeDownloadError` → song becomes `status == "failed"` with `error == ERR_DOWNLOAD`.
- `test_worker_cancel_during_download_stops_cleanly`: `run_download` waits on `stop_event` and raises `DownloadCancelled`; calling `worker.cancel(song_id)` stops it without setting `status == "failed"` and cleans up `.work-*`.

- [ ] **Step 2: Run tests to verify they fail**

Run: `uv run pytest server/tests/test_library.py server/tests/test_jobs.py -v`
Expected: FAIL (`add_youtube` / `run_download` not defined)

- [ ] **Step 3: Implement Library and Worker updates**

In `server/stemapp/library.py`:
- In `_load_song` and `list()`: normalize `data.setdefault("hasVideo", False)`.
- In `add()`: include `"hasVideo": False`.
- Add `add_youtube(self, url: str) -> dict[str, Any]`: create song folder, write `state.json` (`default_state()`) and `song.json` with `title="YouTube video"`, `artist=""`, `duration=0.0`, `frames=0`, `status="waiting"`, `progress=0`, `error=None`, `hasVideo=True`, `sourceUrl=url`, `addedAt=...`.
- In `requeue_unfinished()`: treat `status in ("downloading", "splitting")` identically.

In `server/stemapp/jobs.py`:
- Add `ERR_DOWNLOAD` and `RunDownloadFn` type alias; accept `run_download: RunDownloadFn | None = None` in `Worker.__init__` (defaulting to `download_youtube`).
- In `Worker._process`: before decoding, check if `song.get("sourceUrl")` is set and either `_has_source(song_dir)` is false or `not (song_dir / "video.mp4").is_file()`. If so:
  - Update `status="downloading", progress=0, error=None`.
  - Call `self._run_download(source_url, work_dir, set_progress, stop_event)`.
  - Move downloaded `audio_path` to `song_dir / f"source{audio_path.suffix}"` and `video_path` to `song_dir / "video.mp4"` via `os.replace`.
  - Update `title` and `artist` from `DownloadResult` (if `song["title"] == "YouTube video"` so a user's manual rename is preserved), then reset `best_progress = 0` before setting `status="splitting", progress=0`.
  - Handle `DownloadCancelled` identically to `_Cancelled`, `ENOSPC` → `ERR_DISK`, and other download errors → `ERR_DOWNLOAD`.

- [ ] **Step 4: Run tests to verify they pass**

Run: `uv run pytest server/tests/test_library.py server/tests/test_jobs.py -v`
Expected: PASS

- [ ] **Step 5: Commit**

```powershell
git add server/stemapp/library.py server/stemapp/jobs.py server/tests/test_library.py server/tests/test_jobs.py
git commit -m "feat: support YouTube download stage in library and worker"
```

---

### Task 3: API endpoints for YouTube import and Range video streaming

**Files:**
- Modify: `server/stemapp/api.py`
- Modify: `server/tests/test_api.py`

**Interfaces:**
- Consumes: `InvalidYouTubeUrl`, `validate_youtube_url` from `stemapp.youtube`; `Library.add_youtube`; `WorkerLike.enqueue`
- Produces:
  - `POST /api/songs/youtube` with JSON body `{"url": str}` → `201` Song JSON (or `422` on invalid/playlist URL, `507` on `ENOSPC`)
  - `GET /api/songs/{song_id}/video` → `200`/`206` `video/mp4` with `Accept-Ranges: bytes` and `Cache-Control: private, max-age=31536000, immutable` (or `404` when song or `video.mp4` is missing)

- [ ] **Step 1: Write failing tests in `server/tests/test_api.py`**

- `test_add_youtube_song_enqueues_and_returns_201`: `POST /api/songs/youtube` with `{"url": "https://youtu.be/dQw4w9WgXcQ"}` returns `201`, `hasVideo is True`, `sourceUrl == "https://www.youtube.com/watch?v=dQw4w9WgXcQ"`, and `worker.enqueued == [song["id"]]`.
- `test_add_youtube_song_rejects_invalid_url`: `POST /api/songs/youtube` with `{"url": "https://www.youtube.com/playlist?list=PL123"}` returns `422` with plain `detail` string.
- `test_get_video_supports_range_requests`: create `video.mp4` with known bytes in a song folder; `GET /api/songs/{id}/video` with `Range: bytes=0-9` returns `206`, `content-type: video/mp4`, `content-range: bytes 0-9/...`, and exact 10 bytes.
- `test_get_video_returns_404_for_audio_only_song`: returns `404` when `video.mp4` does not exist.

- [ ] **Step 2: Run tests to verify they fail**

Run: `uv run pytest server/tests/test_api.py -v`
Expected: FAIL (404/405 on new endpoints)

- [ ] **Step 3: Add `POST /api/songs/youtube` and `GET /api/songs/{song_id}/video` in `server/stemapp/api.py`**

- Define `class YouTubeSongRequest(BaseModel): url: str`.
- `add_youtube_song`: validate with `validate_youtube_url(body.url)` (raising `HTTPException(422, detail=str(exc))` on `InvalidYouTubeUrl`), call `library.add_youtube(canonical)` (catching `ENOSPC` → 507), call `worker.enqueue(song["id"])`, return `JSONResponse(status_code=201, content=song)`.
- `get_video`: resolve `song_dir / "video.mp4"`, verify `is_relative_to(song_dir)` and `is_file()`, return `FileResponse(video_path, media_type="video/mp4", headers={"Cache-Control": CACHE_IMMUTABLE})`.

- [ ] **Step 4: Run all backend tests**

Run: `uv run pytest -v`
Expected: PASS

- [ ] **Step 5: Commit**

```powershell
git add server/stemapp/api.py server/tests/test_api.py
git commit -m "feat: add YouTube import and Range video streaming endpoints"
```

---

### Task 4: Frontend types, API client, and Library YouTube import UI

**Files:**
- Modify: `web/src/types.ts`
- Modify: `web/src/api.ts`
- Modify: `web/src/screens/Library.tsx`
- Modify: `web/src/styles.css`
- Modify: `web/src/api.test.ts`
- Modify: `web/src/screens/Library.test.tsx`

**Interfaces:**
- Consumes: `POST /api/songs/youtube`, `GET /api/songs/{id}/video`
- Produces:
  - `SongStatus = 'waiting' | 'downloading' | 'splitting' | 'ready' | 'failed'`
  - `Song` fields: `hasVideo?: boolean; sourceUrl?: string`
  - `api.addYoutube(url: string): Promise<Song>`
  - `api.videoUrl(id: string): string`

- [ ] **Step 1: Write failing tests in `web/src/api.test.ts` and `web/src/screens/Library.test.tsx`**

In `web/src/api.test.ts`:
- `addYoutube` sends `POST /api/songs/youtube` with JSON `{ url }` and returns the song; `videoUrl('abc')` returns `'/api/songs/abc/video'`.

In `web/src/screens/Library.test.tsx`:
- Submitting a YouTube URL in the Library form calls `api.addYoutube`, clears the input, and displays the new song.
- A song with `status: 'downloading', progress: 42` displays `"Downloading, 42%"`, renders a `<progress>` bar, and keeps polling active.
- Server error from `api.addYoutube` displays in the `role="alert"` error banner without clearing the user's typed URL.

- [ ] **Step 2: Run frontend tests to verify they fail**

Run: `npm --prefix web test -- src/api.test.ts src/screens/Library.test.tsx`
Expected: FAIL

- [ ] **Step 3: Implement types, API client, and Library YouTube form**

- Update `web/src/types.ts` (`SongStatus`, `Song.hasVideo`, `Song.sourceUrl`).
- Update `web/src/api.ts` (`addYoutube`, `videoUrl`).
- Update `web/src/screens/Library.tsx`:
  - Add a clean URL form (`input` with `aria-label="YouTube link"`, placeholder `"Paste a YouTube link"`, submit button `"Add YouTube"` or `"Add link"`, disabled while submitting or blank).
  - Include `song.status === 'downloading'` in `hasPending` polling and render `Downloading, ${percent}%` + `<progress>` bar.
- Style the YouTube URL bar in `web/src/styles.css` matching the existing dark theme and 44 px minimum touch height on mobile.

- [ ] **Step 4: Run tests to verify they pass**

Run: `npm --prefix web test -- src/api.test.ts src/screens/Library.test.tsx`
Expected: PASS

- [ ] **Step 5: Commit**

```powershell
git add web/src/types.ts web/src/api.ts web/src/screens/Library.tsx web/src/styles.css web/src/api.test.ts web/src/screens/Library.test.tsx
git commit -m "feat: add YouTube URL import UI to library"
```

---

### Task 5: Audio-video sync hook and shared fullscreen `VideoOverlay`

**Files:**
- Modify: `web/src/Icon.tsx`
- Create: `web/src/useVideoSync.ts`
- Create: `web/src/useVideoSync.test.tsx`
- Create: `web/src/screens/VideoOverlay.tsx`
- Create: `web/src/screens/VideoOverlay.test.tsx`
- Modify: `web/src/styles.css`

**Interfaces:**
- Consumes: `Engine` (`playing`, `position()`, `addEventListener('change' | 'wrapped', ...)`), `IconButton`, `SongState`, `usePlayer` return values
- Produces:
  - `IconName` additions: `'video' | 'expand' | 'controls' | 'close'`
  - `useVideoSync(videoRef: RefObject<HTMLVideoElement | null>, engine: Engine | null, speed: number): { unlock: () => void; syncNow: (t?: number) => void }`
  - `VideoOverlay(props: { src: string; engine: Engine; playing: boolean; speed: number; loopOn: boolean; hasLoop: boolean; click: boolean; drumsMuted: boolean; onTogglePlay: () => void; onBack: () => void; onToggleDrumsMute: () => void; onToggleLoop: () => void; onToggleClick: () => void; onSpeed: (speed: number) => void; onClose: () => void })`

- [ ] **Step 1: Write failing tests in `web/src/useVideoSync.test.tsx` and `web/src/screens/VideoOverlay.test.tsx`**

In `web/src/useVideoSync.test.tsx`:
- Syncs `video.playbackRate = speed / 100` when `speed` changes (e.g., 75 → `0.75`).
- Plays/pauses video on engine `change` events and snaps `video.currentTime` on engine `wrapped` events.
- Corrects drift on animation frame when `|video.currentTime - engine.position()| > 0.15` and `readyState >= 2`, and does NOT throw or stall when `readyState === 0` or `video.play()` rejects.

In `web/src/screens/VideoOverlay.test.tsx`:
- Renders `<video muted playsinline>` with only the corner controls toggle button visible initially (controls bar hidden).
- Clicking the corner button reveals Play/Pause, Back 5 s, Mute Drums, Loop, Click, Speed, and Exit Fullscreen controls; clicking again hides them.
- Clicking Mute Drums calls `onToggleDrumsMute`; pressing `Escape` calls `onClose`; pressing `Space` calls `onTogglePlay`.
- Requests screen wake lock while `playing` is true and releases it on unmount or pause.

- [ ] **Step 2: Run tests to verify they fail**

Run: `npm --prefix web test -- src/useVideoSync.test.tsx src/screens/VideoOverlay.test.tsx`
Expected: FAIL

- [ ] **Step 3: Implement `Icon.tsx` additions, `useVideoSync.ts`, `VideoOverlay.tsx`, and overlay styles**

- Add crisp 24×24 SVG paths for `video`, `expand`, `controls`, and `close` in `web/src/Icon.tsx`.
- Implement `useVideoSync.ts`:
  - `DRIFT_THRESHOLD_S = 0.15`.
  - Keep `video.muted = true` and `video.playbackRate = speed / 100`.
  - Safe seek helper: only assigns `video.currentTime` when `video.readyState >= 1` and `Number.isFinite(t)`.
  - Listen to `engine` `'change'` (play/pause + initial sync) and `'wrapped'` (immediate seek to `engine.position()`).
  - While `engine.playing`, run a `requestAnimationFrame` loop checking drift when `video.readyState >= 2` and correcting if `Math.abs(video.currentTime - t) > DRIFT_THRESHOLD_S`; if video stalled (`video.paused` while `engine.playing` and `readyState >= 2`), call `void video.play().catch(() => {})`.
  - `unlock()` calls `video.play().then(() => { if (!engine?.playing) video.pause(); }).catch(() => {})` synchronously inside a user tap gesture.
- Implement `VideoOverlay.tsx`:
  - Full-viewport fixed container (`position: fixed; inset: 0; z-index: 50; background: #000`, `env(safe-area-inset-*)` padding), `<video muted playsInline preload="auto" />` with `object-fit: contain`.
  - Single low-profile corner `IconButton` (`icon="controls"`, `label="Show controls"` / `"Hide controls"`, ≥44×44 px) toggling `controlsOpen`.
  - Compact bottom control bar when `controlsOpen` is true: Play/Pause, Back 5 s, Mute Drums (`aria-pressed={drumsMuted}`), Loop (`disabled={!hasLoop}`), Click, Speed slider (50–100 step 5), and Close/Exit Fullscreen (`icon="close"`, `label="Exit fullscreen"`).
  - Keyboard listener for `Escape` → `onClose()` and `Space` → `onTogglePlay()` (skipping text inputs; `stopPropagation` so `PlayerPc` doesn't double-toggle `Space`).
  - Wake lock effect while `playing` is true (matching `PlayerPhone`'s visibility-aware wake lock pattern).

- [ ] **Step 4: Run tests to verify they pass**

Run: `npm --prefix web test -- src/useVideoSync.test.tsx src/screens/VideoOverlay.test.tsx`
Expected: PASS

- [ ] **Step 5: Commit**

```powershell
git add web/src/Icon.tsx web/src/useVideoSync.ts web/src/useVideoSync.test.tsx web/src/screens/VideoOverlay.tsx web/src/screens/VideoOverlay.test.tsx web/src/styles.css
git commit -m "feat: add video sync hook and shared fullscreen video overlay"
```

---

### Task 6: Wire video into `PlayerPhone` and `PlayerPc` + E2E coverage

**Files:**
- Modify: `web/src/screens/PlayerPhone.tsx`
- Modify: `web/src/screens/PlayerPc.tsx`
- Modify: `web/src/styles.css`
- Modify: `web/src/screens/PlayerPhone.test.tsx`
- Modify: `web/src/screens/PlayerPc.test.tsx`
- Modify: `server/tests/e2e_server.py`
- Modify/Create: `web/e2e/video.spec.ts`

**Interfaces:**
- Consumes: `api.videoUrl`, `useVideoSync`, `VideoOverlay`, `IconButton` (`video`, `expand`)
- Produces: Complete end-to-end YouTube video companion experience on Phone, iPad, and PC.

- [ ] **Step 1: Write failing tests in `PlayerPhone.test.tsx` and `PlayerPc.test.tsx`**

In `web/src/screens/PlayerPhone.test.tsx`:
- Audio-only song (`hasVideo: false` or omitted): no `"Open video fullscreen"` button is rendered.
- Video song (`hasVideo: true`): `"Open video fullscreen"` button is rendered; clicking it opens `VideoOverlay` with the song's video URL, and toggling Mute Drums inside the overlay updates `state.parts.drums.mute`.

In `web/src/screens/PlayerPc.test.tsx`:
- Audio-only song (`hasVideo: false` or omitted): no video preview or `"Expand video"` button is rendered.
- Video song (`hasVideo: true`): renders a muted `<video playsinline>` preview in `pc-transport` and an `"Expand video"` button; clicking `"Expand video"` opens `VideoOverlay` (and unmounts/hides the mini preview while expanded); closing returns to the mini preview.

- [ ] **Step 2: Run unit tests to verify they fail**

Run: `npm --prefix web test -- src/screens/PlayerPhone.test.tsx src/screens/PlayerPc.test.tsx`
Expected: FAIL

- [ ] **Step 3: Integrate into `PlayerPhone.tsx`, `PlayerPc.tsx`, and `styles.css`**

- `PlayerPhone.tsx`: add `videoOpen` state; when `detail.song.hasVideo` is true, render `<IconButton icon="video" label="Open video fullscreen" onClick={() => setVideoOpen(true)} />` in `phone-header` and render `<VideoOverlay ... />` when `videoOpen` is true.
- `PlayerPc.tsx`: add `videoExpanded` state and `previewVideoRef`; when `detail.song.hasVideo` is true and `!videoExpanded`, render `.pc-video-preview` (16:9 compact container inside `.pc-transport`) containing `<video ref={previewVideoRef} src={api.videoUrl(detail.song.id)} muted playsInline preload="metadata" />` synced with `useVideoSync`, plus `<IconButton icon="expand" label="Expand video" className="pc-video-zoom" onClick={() => setVideoExpanded(true)} />`. When `videoExpanded` is true, render `<VideoOverlay ... />` (and ignore `PlayerPc`'s window `Space` handler while `videoExpanded` is true so `VideoOverlay` owns `Space` and `Escape`).
- `styles.css`: `.pc-video-zoom` starts `opacity: 0` on hover-capable devices and fades to `opacity: 1` on `.pc-video-preview:hover` / `:focus-within`; inside `@media (hover: none)` (iPad/touch), `.pc-video-zoom` stays `opacity: 1` with a ≥44×44 px touch target.

- [ ] **Step 4: Add E2E stand-in downloader and Playwright test**

- In `server/tests/e2e_server.py`: add `fake_download(url, out_dir, on_progress, stop_event)` that writes a short valid WAV (`source.wav`) and a tiny valid MP4 (`video.mp4`, generated once with `imageio-ffmpeg`'s ffmpeg binary via `color=c=black:s=320x180:d=2` + `libx264`), reports progress, and returns `DownloadResult(title="Test Video", artist="Test Band", ...)`. Pass `run_download=fake_download` to `Worker`.
- Add `web/e2e/video.spec.ts` testing: paste YouTube URL in Library → becomes Ready → open on mobile viewport → mute drums → open fullscreen → reveal controls → exit; and on desktop viewport → verify compact video preview + click Expand video → press `Escape` to close.

- [ ] **Step 5: Run full test suite and build**

Run:
```powershell
uv run pytest
npm --prefix web test
npm --prefix web run build
npm --prefix web run e2e
```
Expected: All backend, frontend unit, TypeScript build, and Playwright E2E tests PASS.

- [ ] **Step 6: Commit**

```powershell
git add web/src/screens/PlayerPhone.tsx web/src/screens/PlayerPc.tsx web/src/styles.css web/src/screens/PlayerPhone.test.tsx web/src/screens/PlayerPc.test.tsx server/tests/e2e_server.py web/e2e/video.spec.ts
git commit -m "feat: integrate YouTube video companion into phone and PC players"
```
