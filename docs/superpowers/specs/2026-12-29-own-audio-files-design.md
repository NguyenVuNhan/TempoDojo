# Practise with your own audio files

**Agreed on 29 December 2026.** Start from the coming drum sheet version. Release A works on its own. Release B adds private STEM processing. The owner chose MP3 and WAV, backups **with** the music by default, and an offer to copy practice from YouTube. This supersedes the [earlier backup suggestion](../brainstorms/2026-12-29-own-audio-files.md). The [build plan](../plans/2026-12-29-own-audio-files.md) starts with a real-phone trial. Its limits are proposed acceptance targets. Real-device measurements are pending.

## A · On this device

**Songs → Add song → Choose a file.** Keep one button and automatic detection. The hint reads “MP3, WAV, Guitar Pro, MusicXML or PDF”. Check the contents. Accept playable MP3 including variable bitrate, and standard mono or stereo PCM WAV. Limit each to 300 MB (decimal) and three hours. Read title, artist and embedded cover locally. Use the filename and a music note if missing. Allow renaming. A duplicate offers **Open existing song**.

**“Saved on this device. Keep your original or make a backup.”** Show space used. Browser storage can disappear under pressure or when cleared, even for an installed app. Request persistence and check estimated space, then handle actual write failures. People sharing this browser profile can open local files. No upload, remote artwork lookup or activation for A. After the first complete load, the app and decoder work offline.

**Play.** Upright, put a small cover and title above large beat numbers and the current and next section. Before setup show elapsed time and **Set beat**. Keep the thin bar with A and B, Play, Speed, Loop and More. Sideways, move art left and open sections to the right. **Fill screen** hides art, enlarges the count and names, keeps side controls and reveals the bar on tap. Use the existing rotation fallback. No empty video frame.

**Set beat → Tap tempo** or enter BPM. Tap **One** on a bar start while listening. **Earlier** and **Later** move it by 10 ms. Preview, then **Save**. Allow a new One anywhere. “The click keeps a steady beat. If the song speeds up, set One again.” Use fractional original BPM, accounting for playback speed. The click needs BPM and One. **Count in** needs BPM only and sounds four beats at the effective tempo before Play and each repeat. Otherwise wrap without a gap. Slow down without changing pitch. Keep named sections, exercise links, clean passes, the loop trainer, last speed, click and loop on reopening.

### What stays on the device

Extend `SongKind` with `'audio'` and `Song` with `audio?: AudioInfo`. For audio, `fileId` points to the stored copy, `youtubeId` is null and loops and sections are in seconds of the original. Keep `bpm`, `lastPercent`, `mix`, `sections`, `trainer` and `loop`. The device stores original bytes once, independently of practice edits.

```ts
type AudioInfo = {
  format: 'mp3' | 'wav'
  artist: string
  size: number
  sha256: string
  frames: number      // 44,100 per second after trimming encoder delay
  oneSec: number | null
  countIn: boolean
}
```

Dexie `TempoDojoDb` **4 → 5** adds `audioFiles` (fileId, thumbnail, seek index and readiness), `audioBlocks` (fileId and block number, up to 1 MiB per Blob) and `restoreRows` for temporary records. No rewrite of older songs. Only expose a complete file with its song. Remove local blocks, metadata, sheet and song together. A missing file leaves practice records intact. **Choose original** checks the bytes, even after renaming.

A five-minute stereo float buffer costs 105.84 MB at 44.1 kHz before copies. Decode near the playhead in a worker. Feed five-second stereo Int16 pieces into the same AudioWorklet that runs Signalsmith, the mixer and the click. Keep at most eight decoded pieces. Schedule the count on that clock too. No whole-song decode or video polling.

### Backup is a separate part of A

**Settings → Backup** shows both estimated sizes before starting. **With songs** is selected. **Without the songs** omits MP3 and WAV only. Both include practice, GP/PDF files, settings, log, presets and local corrections. “This backup contains your music. Keep it private.” Never include activation, upload state or split audio.

Write one streaming ZIP64 archive, version 3. Read versions 1 and 2 too. Use bounded reads and writes, progress and **Cancel**. Stage and verify before asking “Replace everything on this device, including your songs, with the backup from [date]?” Keep the old library on failure or cancellation. With music, restore originals offline. Without music, retain identical local files or show **Choose original**. Restoring never starts a STEM request.

- [Chrome on Android from 132](https://developer.chrome.com/blog/new-in-chrome-video-q1-2025?hl=en) supports **Save file** using the save picker and a writable file stream. Detect both on the device.
- [iPhone Safari lacks that picker](https://github.com/mdn/browser-compat-data/blob/main/api/Window.json). [WebKit provides private disk storage](https://webkit.org/blog/12257/the-file-system-access-api-with-origin-private-file-system/) from iOS 15.2. Prepare the ZIP there in a worker. On a fresh tap, offer **Save file** via a download of the finished File or **Share** only if [canShare accepts that file](https://developer.mozilla.org/en-US/docs/Web/API/Navigator/share). “Check [Downloads in Files](https://support.apple.com/en-us/102440) before removing the copy here.” Allow for a temporary copy plus the destination. Neither a ZIP share target nor multi-GB handoff is guaranteed. Test Safari and the Home Screen app separately. If a single handoff fails, offer numbered parts of the same archive or **Without the songs**. “Select all the parts and the last file to restore.”

### Last in A · Copy practice

**Copy practice from a YouTube song? → Choose song** or **Skip**. Play sources separately. Mark the same beat near the start and again near the end. Preview the result. A beat at 12 s in the video and 9 s in the file moves every time by −3 s. Require the second difference to agree within 100 ms. Flag clipped ranges before saving, skip empty ones. Offer **Copy speed only** on drift, missing anchors or a video that cannot play. Copy the last speed, loop and named personal sections, including confirmed corrected boundaries as ordinary sections. Keep the video unchanged. No video sound, split, analysis history or sheet travels with it.

## B · Private STEM processing

After code activation, **Send to STEM** shows size and “STEM will process this recording privately and keep the separate tracks, beats, sections and sheet until you delete them. STEM removes the original after success or within 24 hours of failure.” Require **I have permission to send this recording** and **Send**. Show progress, **Cancel** and **Resume**. Interrupted transfers resume from confirmed blocks. Expire unfinished uploads after 24 hours without activity. Keep A playable throughout.

**Play without drums** switches only on request, at the same position. Add Drums, Sounds, detected beats, editable sections and **Sheet ↔ Song** as results arrive. Keep manual sections and let the player switch between **My beat** and **STEM beats**. Preserve the file clock across encoder padding. On failure offer the original at the same point.

Only the verified person can discover, read, change or delete an upload. NAS schema 5 adds separate private records after a compatibility release. Two devices activated for that person can reconnect identical bytes after consent. Retagged files count as new. No global lookup, shared folder, fingerprint matching in either direction, admin listing, training, reports or public cache. Service processes need access to do the work. Keep private results separate across sign-outs and account changes. Regenerate results from the uploaded original only.

**Remove from this device** leaves STEM alone. **My uploads → Delete from STEM** works even after local removal. Confirm “Delete the split, sheet and corrections from STEM on all your devices? Your original files stay.” Show **Deletion pending** until confirmed. Revoke access immediately on receipt, stop work and purge source, parts, analysis, corrections, identifiers and temporary copies. Account deletion does the same. Clear linked caches on reconnection. User-held backups remain separate.

## When something goes wrong

| Situation | Words and action |
|---|---|
| Too large or long | “Choose a file of 300 MB or less.” or “Choose a recording of three hours or less.” Show the actual size or length. |
| Unsupported, protected or damaged | “We couldn’t read this recording. Try an MP3 or a PCM WAV.” Leave no partial song. |
| Full device | “There isn’t enough room. Free up [size] and try again.” For backup also offer **Without the songs**. |
| Lost original or wrong replacement | “Choose the original recording to play this song.” / “That’s a different file. Your practice is unchanged.” |
| Bad backup or stopped save | “We couldn’t restore this backup. Nothing changed.” / “Backup didn’t finish. Try again or save without the songs.” |
| Timing differs | “These versions don’t stay together. Copy speed only?” |
| Offline, interrupted or full server | “Play the original for now. Resume when connected.” / “STEM has no room. Try again later.” |
| Lost activation or missing split | “Enter your code again.” / “This split is gone. Play the original.” Never upload again automatically. |

## Licences and release boundary

Use [dr_mp3 and dr_wav](https://github.com/mackron/dr_libs/blob/master/LICENSE) under MIT No Attribution, existing Signalsmith Stretch (MIT), [music-metadata](https://github.com/Borewit/music-metadata) and [noble hashes](https://github.com/paulmillr/noble-hashes) (MIT), [zip.js](https://github.com/gildas-lormeau/zip.js) (BSD-3-Clause). Pin versions and include notices. No automatic local beat model in A. Keep [YouTube playback separate](https://developers.google.com/youtube/terms/developer-policies). Private B is for the owner's service. Before sale, restrict processing to uploads, replace uncleared models and remove their drafts per [STEM licences](../../../stem/LICENCES.md). Accounts, privacy terms, production hosting and commercial clearance are separate work.
