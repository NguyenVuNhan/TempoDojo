# YouTube video companion: design

Date: 2026-12-24. Status: approved by the owner on 2026-12-24.

Each decision is tagged with who made it:
- **[Owner]** the owner said it, or saw it described and agreed.
- **[Call]** the designer's choice. The owner can overrule it.

## Why

The owner practices drums at their kit while watching YouTube music videos on their iPhone (and sometimes iPad). They want to mute the drums track in Practice Player so they can hear their own drums over the rest of the band, while watching the music video fullscreen.

It succeeds if the owner can paste a YouTube music video link, open the song on their iPhone, mute the drums, tap fullscreen, and play through the whole song with the video locked in sync and no distractions.

## Goals [Owner]

1. Import a song directly from a YouTube URL in the Library, split its stems and beats as usual, and keep the video saved locally on the PC attached to that song.
2. Play the video muted inside Practice Player, locked in sync with the stem audio engine—including muting parts, slowing down (50%–100%), seeking, and A-B looping—offline over Tailscale with no YouTube ads.
3. On mobile (iPhone and iPad): provide a button to open the video fullscreen, keeping fullscreen uncluttered with a small button to reveal or hide controls.
4. On PC: show a small video preview in the bottom controls section; hovering over it reveals a zoom icon that expands the video to a large/fullscreen view.

## Non-goals (not in this version)

- Streaming live from YouTube embeds during playback. Video is downloaded and served locally from the PC. **[Owner]**
- Attaching a YouTube video to an existing audio-only song. Uploaded audio files stay audio-only with no video UI shown. **[Call]**
- Importing YouTube playlists, channels, or live streams—single video URLs only. **[Call]**
- Supporting private, paywalled, or login-gated videos that require browser cookies. **[Call]**
- Playing the video's own audio track. The stem engine is always the only audio source. **[Owner]**

## Anti-goals (what would make it a failure)

- The video visibly drifts out of sync with the stems, especially after seeking, looping, or changing speed.
- iOS Safari takes over with its native fullscreen video player and pauses or fights with the Web Audio stems.
- Controls clutter or block the fullscreen video while playing drums.
- The iPhone/iPad screen goes to sleep during fullscreen playback.
- A failed YouTube download leaves a broken entry with no clear error message or way to retry.

## Adding a song from YouTube

- **Library UI:** Alongside the existing file upload (**Add song**), the Library provides a way to paste a YouTube link and submit it. **[Owner]**
- **Accepted URLs:** Standard single-video YouTube URLs (`youtube.com/watch?v=…`, `youtu.be/…`, `youtube.com/shorts/…`, `music.youtube.com/watch?v=…`). Playlist-only URLs or non-YouTube URLs are rejected with a plain error message. **[Call]**
- **Download & processing pipeline:**
  1. Submitting a URL creates a song entry immediately (status `waiting`) and queues it on the existing single-song background worker. **[Call]**
  2. When the worker picks it up, it downloads the video and audio using `yt-dlp` (status `downloading` with progress, or reusing the existing progress indicator), targeting an iOS Safari-compatible H.264 MP4 up to 720p (`video.mp4`, with `faststart` so seeking over Tailscale is fast) and audio for splitting (`source.*`). **[Call]**
  3. Title and artist are populated from the YouTube video metadata (parsing `Artist - Title` when present, falling back to video title and uploader/channel), and remain editable in the Library. **[Call]**
  4. Once downloaded, the existing stem-splitting, beat-detection, and waveform-peak steps run unchanged. **[Call]**
  5. If downloading fails (network error, unavailable video, disk full), the song is marked `failed` with a plain error message. **Try again** retries from the download step if the source files are missing, or from splitting if the download already succeeded. **[Call]**
- **Storage:** `video.mp4` lives inside the song's folder (`songs/<id>/video.mp4`), so deleting a song removes its video automatically. `song.json` stores `hasVideo: true` (defaulting to `false` for existing/uploaded songs) and `sourceUrl` (for retry/reference). **[Call]**

## Video delivery and sync

- **Streaming endpoint:** `GET /api/songs/{song_id}/video` serves `video.mp4` with HTTP Range support (`206 Partial Content`) so iOS Safari and desktop browsers can stream and seek smoothly over Tailscale. **[Call]**
- **Audio/video clock:** The `<video>` element is always `muted` with `playsInline` enabled. The Web Audio stem engine remains the master clock. **[Call]**
  - Play, pause, seek, speed changes (50%–100% mapped to `video.playbackRate` 0.5–1.0), and A-B loop wraps all drive the video element. **[Call]**
  - Periodic drift correction (during animation frames while playing) nudges `video.currentTime` back to `engine.position()` if drift exceeds a small threshold (~150 ms), without thrashing or causing stutter. **[Call]**
  - On iOS Safari, video playback is unlocked inside the user's tap gesture (Play or Fullscreen) so subsequent programmatic seeks and loop wraps keep working smoothly. **[Call]**
  - If the video is still buffering while the stems are playing, the stems keep playing cleanly and the video catches up to `engine.position()` once ready. **[Call]**

## Screens

### Shared fullscreen video overlay

Both `PlayerPhone` and `PlayerPc` open the same **in-app fullscreen overlay** (`position: fixed; inset: 0`, black background, video scaled with `object-fit: contain`, respecting iOS safe areas in both portrait and landscape). Using an in-app overlay instead of iOS native `<video>` fullscreen prevents Safari from hijacking audio focus or pausing the Web Audio stems. **[Call]**

- By default, fullscreen shows only the video and one small, low-profile corner button (at least 44×44 px touch target) to reveal or hide controls. **[Owner]**
- Tapping that button toggles a compact control bar with: **[Call]**
  - Play / Pause
  - Back 5 s
  - Mute Drums toggle
  - Loop toggle (when a loop is set)
  - Click toggle
  - Speed control
  - Exit Fullscreen
- Screen wake lock stays active while playing in fullscreen (on both `PlayerPhone` and `PlayerPc`, so iPad stays awake too). **[Call]**
- On devices with a keyboard, `Space` continues to toggle play/pause and `Esc` exits fullscreen. **[Call]**

### Phone (`PlayerPhone` on iPhone)

- Songs without video (`hasVideo: false`) look and behave exactly as they do today. **[Call]**
- Songs with video show a **Video / Fullscreen** icon button in the player that opens the shared fullscreen overlay. **[Owner]**

### PC and iPad (`PlayerPc`)

- Existing viewport routing in `App.tsx` stays unchanged (iPad continues to use `PlayerPc`). **[Call]**
- Songs without video look and behave exactly as they do today. **[Call]**
- Songs with video show a small 16:9 video preview in the bottom transport/controls footer, alongside the playback controls. **[Owner]**
- Hovering over the small preview reveals a zoom/expand icon button; on touch devices without hover (such as iPad, `@media (hover: none)`), the zoom icon stays visible so it can be tapped directly. Clicking or tapping it opens the shared fullscreen overlay. **[Owner]** for hover + zoom on PC; **[Call]** for touch/iPad visibility.

## Constraints

- Must work on the existing stack: Windows PC running Python 3.12 + FastAPI + `uv`, React 19 + TypeScript + Vite frontend, accessed from iPhone/iPad Safari and Chrome over Tailscale HTTPS (`*.ts.net`).
- Existing host/origin security guard in `api.py` and single-song worker concurrency model in `jobs.py` remain intact.
- Automated tests (pytest, vitest, Playwright e2e) must run without hitting real YouTube—using stand-ins/mocks for the downloader just like splitting and beat detection do today. **[Call]**

## Left to the builder

- Exact `yt-dlp` Python package vs CLI invocation, format selector string, and ffmpeg remux/transcode flags (as long as the output is iOS Safari-compatible H.264 MP4 with `faststart`, ≤720p, and audio is cleanly extracted for splitting).
- Exact REST endpoint shape and validation details for adding a YouTube URL (e.g., `POST /api/songs/youtube` with `{ "url": "..." }`) and progress mapping between downloading and splitting.
- Exact placement of the mobile fullscreen trigger button (header vs transport bar) and exact styling, icons, and transition animations matching the existing dark theme.
- Drift-correction threshold tuning and buffering edge-case handling.
