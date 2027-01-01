# Large audio backups on Windows

Trial on 1 January 2027 at `e9c528f`. Chrome 159.0.8154.113, headed, disposable profile, local production build with `VITE_AUDIO_FILES=1`. The PC result cannot close step 8c. Real iPhone Safari, iPhone Home Screen mode, Android Chrome, Safari Downloads and native Share targets still need testing.

## PC results

**Passed the large round trip.** The native picker and the no-picker download each produced a 4,303,368,859-byte external ZIP. For each path the cleared profile recovered 17 songs, 17 ready files, 4,104 blocks, 17 matching SHA-256 digests and zero restore rows. The comparison ZIP was 268,436,926 bytes and its single hash matched.

- **Numbered files passed.** Chrome downloaded 64 × 64 MiB, one 8,401,563-byte tail and an 11,143-byte final JSON file. All 66 files totalled 4,303,380,002 bytes. Selecting them together offline restored all 17 hashes. The smaller set contained five volumes and a 940-byte manifest, totalling 268,437,866 bytes. Its hash also matched.
- **Offline and recovery.** For offline operations the page was loaded first, under service worker control, then Playwright disabled networking and verified `navigator.onLine === false`. The first large offline Save file attempt ended with `download.saveAs: canceled`. The app correctly said the copy was unsaved. Restarting Chrome recovered it. With networking enabled, CDP `Browser.setDownloadBehavior` set to `allow` and a dedicated directory, both the ZIP and numbered downloads succeeded. Both restored offline. A fresh offline export with that CDP setup also downloaded the full ZIP and restored all 17 hashes offline. The initial cancellation is unresolved and was specific to the first automation setup in this trial.
- **Practice-only restore and relink passed.** The 8,843-byte ZIP restored 17 song records and no audio. The screen warned that all 17 needed originals. Choosing the first 256 MiB WAV on its song row restored that recording with the correct hash.
- **Without temporary disk access**, also hide `navigator.storage.getDirectory` before opening settings. With that one relinked recording and 16 missing originals, Chrome saved 33 parts of at most 8 MiB and a 5,668-byte manifest, totalling 268,450,206 bytes. Restore correctly reported 16 missing originals and recovered the linked recording with its original hash. This extra fallback was checked at 256 MiB only.

## How to repeat it

1. Use a fresh localhost origin and profile. Starting free space was 978.68 GB on E (generated files, temporary files, build, profile and downloads) and 48.31 GB on C (worktree).
2. Generate stereo PCM WAVs at 48 kHz, 16 bits. Write a 44-byte RIFF header and fill the file with synthetic sine tones. Use 16 files of exactly 256 MiB at 150 through 195 Hz in 3 Hz steps and one 8 MiB file at 198 Hz. The generator repeated a 1 MiB block and overwrote the first 44 bytes with the header. The total is 4,303,355,904 bytes. Compute SHA-256 while writing. All 17 digests must differ. Use just the first file for the comparison.
3. Use Song → Add song → Choose a file for each WAV. Open Today → Weekly target → With songs → Export backup. For direct saving, choose an external ZIP in Chrome’s native Save As dialog. For the fallback, hide `window.showSaveFilePicker` before opening settings. Wait for the temporary copy, then use Save file or Save in parts. Confirm each download only after it reaches disk.
4. Navigate away and use CDP `Storage.clearDataForOrigin` for the trial origin only. Reopen the app and verify zero songs, files, blocks and restore rows. Select the external file(s) by disk path in Import backup and accept replacement. Recompute each SHA-256 from the restored IndexedDB `audioBlocks` in index order using the song’s audio file and its block ID. Compare against both song metadata and the original disk hash. Check for unpublished rows. A temporary copy in origin-private storage never counts as an export.

## Interrupted operations and compatibility

- **Cancellation preserved data but gave no feedback.** With one 256 MiB recording, tap Cancel at 49% during direct export and again at 49% while checking the ZIP. Both returned to settings with empty result text and no alert. The same song, one audio file, 256 blocks, correct SHA-256 and zero restore rows remained each time. Chrome left a zero-byte destination ZIP on the cancelled save. In `apps/studio-web/src/settings/BackupFiles.tsx`, `run` clears feedback on entry and suppresses the alert on abort.
- **Legacy imports passed.** Separately select v1 and v2 ZIPs containing `tempodojo.json`, each with a distinct metronome stop event, empty presets and progress, empty preferences and null last settings. Include empty songs, sheets and files only for v2. After confirmation each fresh database contained the corresponding event and zero restore rows. This checks format compatibility with minimal fixtures.
- **Quota emulation requires care.** With an 8 MiB song present, set CDP `Storage.overrideQuotaForOrigin` to usage plus 32 MiB. CDP reported 18,492,070 bytes used, quota 52,046,502 and `overrideActive: true`. The page’s `navigator.storage.estimate()` reported 10,755,910,310 bytes of quota. Chrome allowed a complete 256 MiB restore after confirmation. This did not exercise an actual out-of-space failure. The restore preflight in `libs/adapters/storage/src/archive-restore.ts` uses the page estimate.
- **Missing final file rejected.** Omit the JSON from the large set or omit the last numbered ZIP while keeping the JSON in the small set. Both produced “We couldn't restore this backup. Nothing changed.” Existing hashes, song and block counts stayed intact with zero restore rows. The alert did not identify the missing file. `assemble` in `apps/studio-web/src/platform/backup-save.ts` reports corruption for both cases.
- **Quota during no-picker export.** With the 256 MiB library, set CDP quota to 312,484,683 bytes with 278,930,251 used. Saving stopped with “Backup didn't finish. Try again or save without the songs.” Only 158 bytes of file-system usage remained. The song hash matched and staging was empty. The fallback advice is actionable but does not explain the space problem.
- **Simulated low-space restore.** Supply the CDP quota and usage through the page’s storage estimate as well. The same ZIP then produced “There isn't enough room. Free up 225 MB and try again.” The original hash matched and no staging rows remained. A real full disk and an IndexedDB failure partway through restore remain unchecked.

## Measurements

Time includes picker automation or download confirmation and ends at save completion or the restored screen. Hash verification is separate. Memory columns show observed peaks in MiB. CDP sampled the page’s used JS heap and backing storage about every 400 ms. Windows RSS sums the trial Chrome process tree, which can double-count shared memory. The browser column isolates the parent process. The last column samples page backing storage immediately after forced garbage collection every five seconds in the larger runs.

| Input and operation | Seconds | JS heap | Backing | Chrome tree | Browser | Backing after GC |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 256 MiB direct save | 7.0 | 6 | 70 | 634 | 133 | — |
| 256 MiB direct restore | 13.2 | 9 | 98 | 673 | 164 | — |
| 4,104 MiB direct save | 252.8 | 10 | 87 | 692 | 151 | 11 |
| 4,104 MiB direct restore | 238.1 | 7 | 77 | 731 | 181 | 21 |
| 4,104 MiB temporary copy through cancelled handoff | 148.4 | 6 | 50 | 696 | 154 | 9 |
| Retry download from retained copy | 53.8 | 5 | 1 | 514 | 153 | 1 |
| Restore downloaded ZIP | 225.6 | 7 | 81 | 684 | 182 | 21 |
| Split retained copy and save all parts | 135.1 | 6 | 29 | 583 | 166 | 2 |
| Restore all parts | 263.9 | 7 | 81 | 705 | 187 | 21 |
| 256 MiB offline no-picker save | 9.9 | 6 | 41 | 801 | 174 | 1 |
| 256 MiB offline no-picker restore | 12.3 | 6 | 116 | 883 | 200 | 17 |
| 256 MiB split and save | 7.0 | 6 | 29 | 725 | 179 | 1 |
| 256 MiB parts restore | 15.5 | 6 | 75 | 867 | 201 | 18 |
| 4,104 MiB offline no-picker save | 212.8 | 12 | 90 | 709 | 166 | 11 |
| 4,104 MiB offline no-picker restore | 240.6 | 13 | 103 | 811 | 189 | 23 |
| 256 MiB without temporary disk, save | 21.2 | 9 | 116 | 713 | 192 | 16 |
| 256 MiB without temporary disk, restore | 16.2 | 6 | 117 | 747 | 187 | 18 |

No navigation during measured operations. There was no sustained rise proportional to archive size. For example, the large direct restore sampled Chrome tree RSS of 628, 666, 636, 678 and 639 MiB at quarter intervals. It ended at 613 MiB after collection. The largest observed main-page Blob or FileReader read was 1 MiB on export and parts restore, 128 KiB on single ZIP restore. The archive reader wraps selected Files in a Blob and slices it. No whole recording or large archive read was observed.

**The 32 MiB live-buffer ceiling remains unproven.** Sampled page backing storage after collection stayed below 32 MiB. Raw backing storage reached 117 MiB even in the smaller trial and includes garbage awaiting collection. Neither measurement isolates live archive buffers across the page, worker and browser or excludes peaks between samples. Forced collection also affects timings.
